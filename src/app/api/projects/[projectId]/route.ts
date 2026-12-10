import { NextResponse } from "next/server";
import { readProjectById, updateProject, type ProjectPatch } from "@/lib/project-db";
import {
  canAssignProjectOwner,
  canManageProjectStakeholders,
} from "@/lib/permissions";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";

type UpdateProjectBody = ProjectPatch;

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ projectId: string }> },
) {
  const { projectId } = await params;
  const project = await readProjectById(projectId);

  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  return NextResponse.json(project);
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ projectId: string }> },
) {
  const { projectId } = await params;
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
  const body = (await request.json()) as UpdateProjectBody;

  if (body.owner !== undefined && !canAssignProjectOwner(actor.role)) {
    return NextResponse.json(
      { error: `Role "${actor.role}" cannot reassign project owner` },
      { status: 403 },
    );
  }

  if (
    (body.projectStakeholders !== undefined ||
      body.relatedOrganizations !== undefined ||
      body.team !== undefined ||
      body.removedStakeholders !== undefined) &&
    !canManageProjectStakeholders(actor.role)
  ) {
    return NextResponse.json(
      { error: `Role "${actor.role}" cannot update project relationships` },
      { status: 403 },
    );
  }

  if (
    body.owner === undefined &&
    body.team === undefined &&
    body.projectStakeholders === undefined &&
    body.relatedOrganizations === undefined &&
    body.removedStakeholders === undefined &&
    body.linkedCompanyId === undefined &&
    body.objective === undefined &&
    body.problem === undefined &&
    body.successCriteria === undefined &&
    body.discoveryAnswers === undefined &&
    body.understanding === undefined &&
    body.mailKeywords === undefined &&
    body.name === undefined &&
    body.kind === undefined &&
    body.status === undefined &&
    body.stage === undefined &&
    body.priority === undefined &&
    body.health === undefined &&
    body.strategicImportance === undefined &&
    body.linkedDealId === undefined
  ) {
    return NextResponse.json({ error: "No project updates provided" }, { status: 400 });
  }

  try {
    const updated = await updateProject(projectId, body);
    return NextResponse.json(updated);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Update failed";
    const status = message.includes("not found") ? 404 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
