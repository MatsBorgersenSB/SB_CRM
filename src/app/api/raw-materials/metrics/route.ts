import { NextResponse } from "next/server";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";
import { sharePointErrorResponse } from "@/services/sharepoint/server/api-utils";
import { getServerSharePointServices } from "@/services/sharepoint/factory";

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

  try {
    const { rawMaterials } = getServerSharePointServices();
    const metrics = await rawMaterials.getMetrics();
    return NextResponse.json(metrics);
  } catch (error) {
    return sharePointErrorResponse(error);
  }
}
