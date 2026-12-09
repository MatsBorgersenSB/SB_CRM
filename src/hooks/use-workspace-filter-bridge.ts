"use client";

import { useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import type { WorkspaceFilterId, WorkspaceFilterValues } from "@/types/workspace-filters";
import { consumeWorkspaceFilters, parseFilterParams } from "@/lib/workspace-filter-bridge";

export function useWorkspaceFilterBridge(
  workspace: WorkspaceFilterId,
  filterKeys: string[],
  apply: (patch: {
    filters?: WorkspaceFilterValues;
    search?: string;
    owner?: string;
  }) => void,
  defaults?: WorkspaceFilterValues,
): void {
  const searchParams = useSearchParams();
  const queryString = searchParams.toString();
  const prevQueryRef = useRef<string | null>(null);

  useEffect(() => {
    const isInitialMount = prevQueryRef.current === null;
    const queryChanged = prevQueryRef.current !== queryString;
    prevQueryRef.current = queryString;

    if (isInitialMount) {
      const fromStorage = consumeWorkspaceFilters(workspace);
      if (fromStorage) {
        apply({
          filters: defaults ? { ...defaults, ...fromStorage.filters } : fromStorage.filters,
          search: fromStorage.search,
          owner: fromStorage.owner,
        });
        return;
      }
    }

    if (!queryChanged) return;

    const fromUrl = parseFilterParams(new URLSearchParams(queryString), filterKeys);
    const hasUrlFilters =
      Object.keys(fromUrl.filters).length > 0 ||
      fromUrl.search.length > 0 ||
      fromUrl.owner !== "all";

    if (hasUrlFilters) {
      apply({
        filters: defaults ? { ...defaults, ...fromUrl.filters } : fromUrl.filters,
        search: fromUrl.search || undefined,
        owner: fromUrl.owner !== "all" ? fromUrl.owner : undefined,
      });
    } else if (!isInitialMount && defaults) {
      // Navigated back to the clean root route (e.g. /companies) from a filtered link.
      apply({
        filters: { ...defaults },
        search: "",
        owner: "all",
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-apply when workspace or URL query changes
  }, [workspace, queryString]);
}
