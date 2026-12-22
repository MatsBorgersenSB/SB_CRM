import { Suspense } from "react";
import { DocumentsLibraryShell } from "@/components/layout/documents-library-shell";
import { WorkspaceLoading } from "@/components/ui/workspace-feedback";
import {
  readLiveActivities,
  readLiveCompanies,
  readLivePipelines,
  readLiveSmartDocsLibrary,
} from "@/lib/prisma-data";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function DocumentsLibraryPage() {
  const [pipelines, companies, activities, library] = await Promise.all([
    readLivePipelines(),
    readLiveCompanies(),
    readLiveActivities(),
    readLiveSmartDocsLibrary(),
  ]);

  return (
    <Suspense fallback={<WorkspaceLoading label="Loading documents" />}>
      <DocumentsLibraryShell
        companies={companies}
        pipelines={pipelines}
        activities={activities}
        library={library}
      />
    </Suspense>
  );
}
