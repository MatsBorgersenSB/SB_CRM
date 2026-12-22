"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { AttentionItem, AttentionQueue } from "@/types/attention-item";
import type { Activity } from "@/types/activity";
import type { StandardBioUserRecord } from "@/types/user-access";
import type { FilterDefinition, WorkspaceFilterValues } from "@/types/workspace-filters";
import { flattenAttentionQueue } from "@/types/attention-item";
import {
  dedupeAttentionByCompany,
  isCommitmentItem,
  TODAY_ATTENTION_VISIBLE,
} from "@/lib/attention-focus";
import {
  ATTENTION_OWNER_ALL,
  ATTENTION_OWNER_MINE,
  attentionOwnerOptions,
  buildTodayFilterHref,
  filterAttentionItems,
  parseTodayFilters,
} from "@/lib/attention-queue-filters";
import { filterDismissedAttentionItems } from "@/lib/attention-dismiss-store";
import { AttentionQueueTable } from "@/components/attention/attention-queue-table";
import { FilterToolbar } from "@/components/ui/filter-toolbar";

const subscribeNever = () => () => {};

type MyAttentionPanelProps = {
  queue: AttentionQueue;
  /** Max items on home (information budget). */
  limit?: number;
  /** Filter to a specific owner's queue (from Opportunities owner link). */
  ownerFilter?: string;
  onClearOwnerFilter?: () => void;
  onVisibleItemsChange?: (items: AttentionItem[]) => void;
  loadFailed?: boolean;
  onDoVerb?: (item: AttentionItem) => void;
  onScheduleMeeting?: (item: AttentionItem) => void;
  userEmail?: string;
  userDisplayName?: string;
  activities?: Activity[];
  assignableUsers?: StandardBioUserRecord[];
};

export function MyAttentionPanel({
  queue,
  limit = TODAY_ATTENTION_VISIBLE,
  ownerFilter,
  onClearOwnerFilter,
  onVisibleItemsChange,
  loadFailed = false,
  onDoVerb,
  onScheduleMeeting,
  userEmail,
  userDisplayName,
  activities,
  assignableUsers,
}: MyAttentionPanelProps) {
  // Dismissals live in localStorage: false on the server and first client render, true after.
  const hydrated = useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
  const [showAll, setShowAll] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();
  const seeded = parseTodayFilters({
    owner: ownerFilter ?? searchParams.get("owner"),
    kind: searchParams.get("kind"),
    due: searchParams.get("due"),
    q: searchParams.get("q"),
  });
  const seededOwner =
    userDisplayName && seeded.owner.toLowerCase() === userDisplayName.trim().toLowerCase()
      ? ATTENTION_OWNER_MINE
      : seeded.owner;
  const [owner, setOwner] = useState(seededOwner);
  const [search, setSearch] = useState(seeded.search);
  const [filters, setFilters] = useState<WorkspaceFilterValues>({
    kind: seeded.kinds,
    due: seeded.due,
  });

  const urlKey = searchParams.toString();
  const [seenUrlKey, setSeenUrlKey] = useState(urlKey);
  if (urlKey !== seenUrlKey) {
    setSeenUrlKey(urlKey);
    setOwner(seededOwner);
    setSearch(seeded.search);
    setFilters({ kind: seeded.kinds, due: seeded.due });
  }

  const writeFilters = (
    nextOwner: string,
    nextFilters: WorkspaceFilterValues,
    nextSearch: string,
  ) => {
    router.replace(
      buildTodayFilterHref({
        owner: nextOwner,
        kinds: Array.isArray(nextFilters.kind) ? nextFilters.kind : [],
        due: typeof nextFilters.due === "string" ? nextFilters.due : "all",
        search: nextSearch,
      }),
      { scroll: false },
    );
  };

  const dismissedRows = useMemo(() => {
    const rows = flattenAttentionQueue(queue, { includeHealthy: false });
    return hydrated ? filterDismissedAttentionItems(rows) : rows;
  }, [queue, hydrated]);

  // Dismiss first, then filter, then one row per company — dismissing the lead item reveals the next.
  const allItems = useMemo(
    () => dedupeAttentionByCompany(dismissedRows),
    [dismissedRows],
  );
  const filteredItems = useMemo(
    () =>
      dedupeAttentionByCompany(
        filterAttentionItems(dismissedRows, {
          owner,
          kinds: Array.isArray(filters.kind) ? filters.kind : [],
          due: typeof filters.due === "string" ? filters.due : "all",
          search,
          currentUserName: userDisplayName,
        }),
      ),
    [dismissedRows, filters.due, filters.kind, owner, search, userDisplayName],
  );

  const extraFiltersActive =
    search.trim().length > 0 ||
    (Array.isArray(filters.kind) && filters.kind.length > 0) ||
    (typeof filters.due === "string" && filters.due !== "all") ||
    owner !== seededOwner;
  const hasPromise = filteredItems.some((item) => isCommitmentItem(item));
  const filtersActive = extraFiltersActive || owner !== ATTENTION_OWNER_ALL;

  const items = showAll || extraFiltersActive ? filteredItems : filteredItems.slice(0, limit);
  const hiddenCount = filteredItems.length - items.length;

  useEffect(() => {
    onVisibleItemsChange?.(filteredItems);
  }, [filteredItems, onVisibleItemsChange]);

  const ownerOptions = useMemo(
    () => attentionOwnerOptions(allItems, userDisplayName),
    [allItems, userDisplayName],
  );
  const filterDefinitions = useMemo<FilterDefinition[]>(
    () => [
      {
        id: "kind",
        label: "Kind",
        mode: "multi",
        options: [
          { value: "promise", label: "Promises" },
          { value: "mail", label: "Mail" },
          { value: "quiet", label: "Quiet relationships" },
          { value: "other", label: "Other work" },
        ],
      },
      {
        id: "due",
        label: "Due",
        mode: "single",
        emptyValue: "all",
        options: [
          { value: "overdue", label: "Overdue" },
          { value: "today", label: "Due today" },
          { value: "dated", label: "Has a date" },
          { value: "undated", label: "No date" },
        ],
      },
    ],
    [],
  );

  const emptyMessage = loadFailed
    ? "This list is incomplete because a feed failed. Try again before treating the day as empty."
    : extraFiltersActive
      ? "Nothing matches these filters."
      : owner === ATTENTION_OWNER_MINE
        ? "Nothing in your queue right now."
        : "Nothing needs attention right now. New work shows up in this list.";

  const clearAll = () => {
    setOwner(ATTENTION_OWNER_ALL);
    setSearch("");
    setFilters({ kind: [], due: "all" });
    onClearOwnerFilter?.();
    writeFilters(ATTENTION_OWNER_ALL, { kind: [], due: "all" }, "");
  };

  if (allItems.length === 0 && !filtersActive) {
    return <p className="text-sm text-carbon-blue/65">{emptyMessage}</p>;
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-carbon-blue/60">
        {hasPromise
          ? "Mark done closes a promise here. Move changes the due date. Hand off gives it to a colleague. Cancel stops further action, and needs a reason."
          : "Cancel stops further action, and needs a reason."}
      </p>
      <div className="-mx-6">
        <FilterToolbar
          filters={filterDefinitions}
          values={filters}
          onChange={(id, value) => {
            const next = { ...filters, [id]: value };
            setFilters(next);
            writeFilters(owner, next, search);
          }}
          search={search}
          onSearchChange={(value) => {
            setSearch(value);
            writeFilters(owner, filters, value);
          }}
          searchPlaceholder="Search who, company, or mail…"
          owners={ownerOptions}
          ownerValue={owner}
          onOwnerChange={(value) => {
            setOwner(value);
            writeFilters(value, filters, search);
          }}
          entityLabel="attention items"
          totalCount={allItems.length}
          filteredCount={filteredItems.length}
          defaultValues={{ kind: [], due: "all" }}
          onClearAll={clearAll}
        />
      </div>
      {filteredItems.length === 0 ? (
        <p className="text-sm text-carbon-blue/65">{emptyMessage}</p>
      ) : (
        <AttentionQueueTable
          items={items}
          emptyMessage={emptyMessage}
          onDoVerb={onDoVerb}
          onScheduleMeeting={onScheduleMeeting}
          userEmail={userEmail}
          userDisplayName={userDisplayName}
          activities={activities}
          assignableUsers={assignableUsers}
        />
      )}
      {hiddenCount > 0 ? (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="self-start text-[13px] font-semibold text-carbon-blue hover:text-upcycle-orange"
        >
          Show {hiddenCount} more
        </button>
      ) : showAll && filteredItems.length > limit && !extraFiltersActive ? (
        <button
          type="button"
          onClick={() => setShowAll(false)}
          className="self-start text-[13px] font-semibold text-carbon-blue hover:text-upcycle-orange"
        >
          Show the first {limit}
        </button>
      ) : null}
    </div>
  );
}
