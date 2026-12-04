"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import type { AttentionItem, AttentionQueue } from "@/types/attention-item";
import { flattenAttentionQueue } from "@/types/attention-item";
import {
  dedupeAttentionByCompany,
  TODAY_ATTENTION_VISIBLE,
} from "@/lib/attention-focus";
import { filterDismissedAttentionItems } from "@/lib/attention-dismiss-store";
import { AttentionQueueTable } from "@/components/attention/attention-queue-table";

const subscribeNever = () => () => {};

type MyAttentionPanelProps = {
  queue: AttentionQueue;
  /** Max items on home (information budget). */
  limit?: number;
  /** Filter to a specific owner's queue (from Opportunities owner link). */
  ownerFilter?: string;
  loadFailed?: boolean;
  onDoVerb?: (item: AttentionItem) => void;
  onScheduleMeeting?: (item: AttentionItem) => void;
  userEmail?: string;
  userDisplayName?: string;
};

export function MyAttentionPanel({
  queue,
  limit = TODAY_ATTENTION_VISIBLE,
  ownerFilter,
  loadFailed = false,
  onDoVerb,
  onScheduleMeeting,
  userEmail,
  userDisplayName,
}: MyAttentionPanelProps) {
  // Dismissals live in localStorage: false on the server and first client render, true after.
  const hydrated = useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
  const [showAll, setShowAll] = useState(false);

  // Dismiss first, then one row per company — dismissing the lead item reveals the next.
  const allItems = useMemo(() => {
    let rows = flattenAttentionQueue(queue, { includeHealthy: false });

    if (ownerFilter) {
      rows = rows.filter(
        (item) => item.ownerLabel?.toLowerCase() === ownerFilter.toLowerCase(),
      );
    }

    return dedupeAttentionByCompany(hydrated ? filterDismissedAttentionItems(rows) : rows);
  }, [queue, ownerFilter, hydrated]);

  const items = showAll || ownerFilter ? allItems : allItems.slice(0, limit);
  const hiddenCount = allItems.length - items.length;

  const emptyMessage = loadFailed
    ? "This list is incomplete because a feed failed. Try again before treating the day as empty."
    : ownerFilter
      ? `No attention items in ${ownerFilter}'s queue right now.`
      : "Nothing needs attention right now. New work shows up in this list.";

  if (items.length === 0) {
    return <p className="text-sm text-carbon-blue/65">{emptyMessage}</p>;
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-carbon-blue/60">
        Schedule follow-up call opens a phone-call plan. Set aside leaves the row off this list.
      </p>
      <AttentionQueueTable
        items={items}
        emptyMessage={emptyMessage}
        onDoVerb={onDoVerb}
        onScheduleMeeting={onScheduleMeeting}
        userEmail={userEmail}
        userDisplayName={userDisplayName}
      />
      {hiddenCount > 0 ? (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="self-start text-[13px] font-semibold text-carbon-blue hover:text-upcycle-orange"
        >
          Show {hiddenCount} more
        </button>
      ) : showAll && allItems.length > limit && !ownerFilter ? (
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
