import { KnowledgeShell } from "@/components/layout/knowledge-shell";
import { readLiveResearchReports } from "@/lib/prisma-data";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type KnowledgePageProps = {
  searchParams?: Promise<{ report?: string }>;
};

export default async function KnowledgePage({ searchParams }: KnowledgePageProps) {
  const resolvedParams = searchParams ? await searchParams : undefined;
  const researchReports = await readLiveResearchReports();

  return (
    <KnowledgeShell
      researchReports={researchReports}
      selectedReportId={resolvedParams?.report?.trim() || undefined}
    />
  );
}
