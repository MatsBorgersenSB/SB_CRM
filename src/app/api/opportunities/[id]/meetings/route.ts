import { NextResponse } from "next/server";
import { getPrisma } from "@/lib/prisma";
import {
  readMeetingsForOpportunity,
} from "@/lib/meeting-intelligence-data";
import { requireOpportunityAccess } from "@/lib/security/opportunity-access";
import { requireSessionActorResponse } from "@/lib/security/session-actor";
import type { CommitmentState } from "@/generated/prisma";

const COMMITMENT_STATES: CommitmentState[] = [
  "proposed",
  "confirmed",
  "completed",
  "dismissed",
];

function isCommitmentState(value: unknown): value is CommitmentState {
  return typeof value === "string" && COMMITMENT_STATES.includes(value as CommitmentState);
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const gate = await requireSessionActorResponse();
  if (gate.error) return gate.error;
  const { actor } = gate;

  const { id: opportunityKey } = await params;

  try {
    const access = await requireOpportunityAccess(actor, opportunityKey);
    if (access.error) {
      return NextResponse.json(
        { error: access.error.message, opportunityKey, meetings: [] },
        { status: access.error.status },
      );
    }

    const meetings = await readMeetingsForOpportunity(access.opportunityId);
    return NextResponse.json({
      opportunityId: access.opportunityId,
      meetings,
    });
  } catch (error) {
    console.error("[meetings GET]", error);
    return NextResponse.json(
      {
        error: "Failed to load meetings",
        detail: error instanceof Error ? error.message : "Unknown error",
        meetings: [],
      },
      { status: 500 },
    );
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const gate = await requireSessionActorResponse();
  if (gate.error) return gate.error;
  const { actor } = gate;

  if (actor.role === "client_lead") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id: opportunityKey } = await params;

  try {
    const access = await requireOpportunityAccess(actor, opportunityKey);
    if (access.error) {
      return NextResponse.json(
        { error: access.error.message },
        { status: access.error.status },
      );
    }

    const body = (await request.json()) as {
      commitmentId?: string;
      status?: unknown;
      confirmedByUserId?: string | null;
    };

    if (!body.commitmentId || typeof body.commitmentId !== "string") {
      return NextResponse.json({ error: "commitmentId is required" }, { status: 400 });
    }
    if (!isCommitmentState(body.status)) {
      return NextResponse.json({ error: "Invalid commitment status" }, { status: 400 });
    }

    const prisma = getPrisma();
    const commitment = await prisma.meetingCommitmentRecord.findFirst({
      where: {
        id: body.commitmentId,
        meeting: { opportunityId: access.opportunityId },
      },
    });

    if (!commitment) {
      return NextResponse.json({ error: "Commitment not found" }, { status: 404 });
    }

    const nextStatus = body.status;
    const mayOverrideConfirmer =
      actor.enterpriseRole === "ADMIN" || actor.enterpriseRole === "MANAGER";
    const confirmedByUserId =
      nextStatus === "confirmed"
        ? mayOverrideConfirmer && body.confirmedByUserId?.trim()
          ? body.confirmedByUserId.trim()
          : actor.userId
        : nextStatus === "proposed"
          ? null
          : commitment.confirmedByUserId;

    const updated = await prisma.meetingCommitmentRecord.update({
      where: { id: commitment.id },
      data: {
        status: nextStatus,
        confirmedByUserId,
        confirmedAt: nextStatus === "confirmed" ? new Date() : null,
      },
    });

    return NextResponse.json({
      commitment: {
        id: updated.id,
        description: updated.description,
        ownerEmail: updated.ownerEmail,
        dueDate: updated.dueDate?.toISOString() ?? null,
        status: updated.status,
        confirmedByUserId: updated.confirmedByUserId,
        confirmedAt: updated.confirmedAt?.toISOString() ?? null,
      },
    });
  } catch (error) {
    console.error("[meetings PATCH]", error);
    return NextResponse.json(
      {
        error: "Failed to update commitment",
        detail: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 },
    );
  }
}
