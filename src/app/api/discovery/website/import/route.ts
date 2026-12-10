import { NextResponse } from "next/server";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";
import { revalidatePath } from "next/cache";
import { resolveActorAccountOwner } from "@/lib/company-owner-server";
import {
  importDiscoveredContactForCompany,
  importWebsiteDiscovery,
  upsertCompanyFromDiscovery,
} from "@/lib/discovery/website-import";
import type { WebsiteDiscoveryResult } from "@/lib/discovery/types";
import type { SharePointPerson } from "@/types/company";
import { companyRouteKey } from "@/types/company-360";

function revalidateCompanySurfaces() {
  revalidatePath("/companies");
  revalidatePath("/contacts");
}

export async function POST(request: Request) {
  let body: {
    discovery?: WebsiteDiscoveryResult;
    selectedContactIds?: string[];
    phase?: "full" | "company" | "contact";
    companyId?: string;
    contactId?: string;
    accountOwner?: SharePointPerson | null;
  };

  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  if (!body.discovery?.company?.name?.trim()) {
    return NextResponse.json({ error: "Discovery payload is required" }, { status: 400 });
  }

  const phase = body.phase ?? "full";
  let actor;
  try {
    actor = await requireSessionActor();
  } catch (error) {
    if (error instanceof SessionActorError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
  const accountOwner = await resolveActorAccountOwner(actor, body.accountOwner);

  try {
    if (phase === "company") {
      const result = await upsertCompanyFromDiscovery(body.discovery, accountOwner);
      revalidateCompanySurfaces();
      const key = companyRouteKey(result.company);
      return NextResponse.json({
        ...result,
        company: result.company,
        href: `/companies/${encodeURIComponent(key)}`,
      });
    }

    if (phase === "contact") {
      if (!body.companyId || !body.contactId) {
        return NextResponse.json(
          { error: "companyId and contactId are required for contact import" },
          { status: 400 },
        );
      }

      const contact = body.discovery.contacts.find((c) => c.id === body.contactId);
      if (!contact) {
        return NextResponse.json({ error: "Contact not found in discovery" }, { status: 404 });
      }

      const result = await importDiscoveredContactForCompany(
        body.companyId,
        contact,
        accountOwner,
      );
      revalidateCompanySurfaces();
      return NextResponse.json(result);
    }

    const result = await importWebsiteDiscovery({
      discovery: body.discovery,
      selectedContactIds: body.selectedContactIds ?? [],
      accountOwner,
    });

    revalidateCompanySurfaces();
    const key = companyRouteKey(result.company);
    return NextResponse.json({
      ...result,
      href: `/companies/${encodeURIComponent(key)}`,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Import failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
