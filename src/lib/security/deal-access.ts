import { NextResponse } from "next/server";
import { ownerIdFromPerson } from "@/lib/company-owner";
import { actorCanAccessResource } from "@/lib/security/rbac";
import type { SessionActor } from "@/lib/security/session-actor";
import { getServerSharePointServices } from "@/services/sharepoint/factory";
import type { Deal } from "@/types/deal";

/** Load a SharePoint deal and enforce ownership for the session actor. */
export async function requireDealAccess(
  actor: SessionActor,
  dealId: string,
): Promise<
  | { deal: Deal; error?: undefined }
  | { deal?: undefined; error: NextResponse }
> {
  const { deals } = getServerSharePointServices();
  const deal = await deals.getById(dealId).catch(() => null);
  if (!deal) {
    return { error: NextResponse.json({ error: "Deal not found" }, { status: 404 }) };
  }
  if (!actorCanAccessResource(actor, ownerIdFromPerson(deal.opportunityOwner))) {
    return {
      error: NextResponse.json(
        {
          error:
            "You do not have access to this opportunity. You must own it, or sign in with a manager/admin account.",
        },
        { status: 403 },
      ),
    };
  }
  return { deal };
}
