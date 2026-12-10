import { NextResponse } from "next/server";
import { loadCorrespondenceEvidenceByCompanyId } from "@/lib/company-correspondence-data";
import { buildUniversalSearchIndex } from "@/lib/universal-search-index";
import {
  readLiveFocusContext,
  readLiveInventory,
  readLiveResearchReports,
  readLiveSmartDocsLibrary,
} from "@/lib/prisma-data";
import {
  requireSessionActor,
  SessionActorError,
} from "@/lib/security/session-actor";
import { listPendingTenders } from "@/lib/tenders/queries";
import { readMarketFacts } from "@/lib/market-facts-data";

/**
 * Global Search / Ask index — same live portfolio as Contacts / Company 360.
 * Includes SmartDocs, mail correspondence, open tenders, and confirmed market facts as knowledge.
 */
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

  const [focus, inventory, researchReports] = await Promise.all([
    readLiveFocusContext(),
    readLiveInventory(),
    readLiveResearchReports(),
  ]);

  const [correspondenceByCompanyId, smartDocs, tenders, marketFacts] = await Promise.all([
    loadCorrespondenceEvidenceByCompanyId(focus.companies, { take: 100 }).catch(
      () => new Map(),
    ),
    readLiveSmartDocsLibrary().catch(() => []),
    listPendingTenders({ take: 20 }).catch(() => []),
    readMarketFacts().catch(() => []),
  ]);

  const index = buildUniversalSearchIndex(
    focus.companies,
    focus.pipelines,
    focus.activities,
    inventory,
    focus.commercialPackages,
    researchReports,
    { correspondenceByCompanyId, smartDocs, tenders, marketFacts },
  );

  return NextResponse.json({
    index,
    meta: {
      companies: focus.companies,
      pipelines: focus.pipelines,
      activities: focus.activities,
      commercialPackages: focus.commercialPackages,
      source: focus.source,
    },
  });
}
