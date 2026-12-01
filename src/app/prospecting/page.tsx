import { ProspectingRadarWorkspace } from "@/components/prospecting/prospecting-radar-workspace";
import { readMarketFacts } from "@/lib/market-facts-data";
import { readLiveCompanies } from "@/lib/prisma-data";
import { listPendingTenders } from "@/lib/tenders/queries";
import type { TenderListItem } from "@/lib/tenders/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function ProspectingRadarPage() {
  let tenders: TenderListItem[] = [];
  try {
    tenders = await listPendingTenders();
  } catch (error) {
    console.warn(
      "[prospecting] Unable to load tenders:",
      error instanceof Error ? error.message : error,
    );
  }

  const [companies, marketFacts] = await Promise.all([
    readLiveCompanies().catch(() => []),
    readMarketFacts().catch(() => []),
  ]);

  return (
    <ProspectingRadarWorkspace
      tenders={tenders}
      companies={companies}
      marketFacts={marketFacts}
    />
  );
}
