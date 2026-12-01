import { NextResponse } from "next/server";
import { resolveRequestRole } from "@/lib/api-auth";
import { auth } from "@/lib/auth";
import { canUploadSmartDocs } from "@/lib/permissions";
import {
  deleteMarketFactRecord,
  isCatalogMarketFactId,
  readMarketFacts,
  saveMarketFactDecision,
} from "@/lib/market-facts-data";

export async function GET() {
  const facts = await readMarketFacts();
  return NextResponse.json({ facts });
}

export async function POST(request: Request) {
  const role = await resolveRequestRole(request);
  if (!canUploadSmartDocs(role) && role !== "admin") {
    return NextResponse.json(
      { error: "You cannot confirm market facts with this role" },
      { status: 403 },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    factId?: unknown;
    decision?: unknown;
  } | null;
  const factId = typeof body?.factId === "string" ? body.factId.trim() : "";
  const decision =
    body?.decision === "confirmed" ||
    body?.decision === "dismissed" ||
    body?.decision === "pending"
      ? body.decision
      : null;
  if (!factId || !decision) {
    return NextResponse.json(
      { error: "factId and decision (confirmed, dismissed, or pending) are required" },
      { status: 400 },
    );
  }

  const session = await auth().catch(() => null);
  const decidedBy = session?.user?.email ?? session?.user?.name ?? role;

  try {
    const facts = await saveMarketFactDecision(factId, decision, decidedBy);
    return NextResponse.json({ facts });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save market fact";
    const status = message.startsWith("Unknown market fact id") ? 404 : 500;
    console.warn("[market-facts] save failed:", message);
    return NextResponse.json({ error: message }, { status });
  }
}

export async function DELETE(request: Request) {
  const role = await resolveRequestRole(request);
  if (!canUploadSmartDocs(role) && role !== "admin") {
    return NextResponse.json(
      { error: "You cannot delete market facts with this role" },
      { status: 403 },
    );
  }

  const url = new URL(request.url);
  const factId = url.searchParams.get("factId")?.trim() ?? "";
  if (!factId || isCatalogMarketFactId(factId)) {
    return NextResponse.json(
      { error: "Provide a custom factId to delete" },
      { status: 400 },
    );
  }

  try {
    const facts = await deleteMarketFactRecord(factId);
    return NextResponse.json({ facts });
  } catch (error) {
    console.warn(
      "[market-facts] delete failed:",
      error instanceof Error ? error.message : error,
    );
    return NextResponse.json({ error: "Could not delete market fact" }, { status: 500 });
  }
}
