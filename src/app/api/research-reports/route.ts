import { NextResponse } from "next/server";
import { createResearchReport } from "@/lib/pipeline-db";
import { readLiveResearchReports } from "@/lib/prisma-data";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";
import type { DeepResearchBriefing } from "@/types/deep-research";

export async function GET() {
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const reports = await readLiveResearchReports();
  return NextResponse.json({ reports });
}

export async function POST(request: Request) {
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  try {
    const body = (await request.json()) as {
      briefing: DeepResearchBriefing;
      generatedBy?: string;
      companyId?: string;
      dealId?: string;
      contactId?: string;
    };

    if (!body.briefing) {
      return NextResponse.json({ error: "briefing is required" }, { status: 400 });
    }

    const report = await createResearchReport(body.briefing, {
      generatedBy: body.generatedBy ?? "SmartAssist",
      companyId: body.companyId,
      dealId: body.dealId,
      contactId: body.contactId,
    });

    return NextResponse.json({ report });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to create report" },
      { status: 500 },
    );
  }
}
