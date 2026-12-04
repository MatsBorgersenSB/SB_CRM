"use client";

import { formatDate } from "@/lib/regional-format-preference";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { resolveAttentionActions } from "@/lib/attention-action-resolver";
import {
  dismissAttentionItem,
  filterDismissedAttentionItems,
  forgetAttentionSetAside,
  persistAttentionSetAside,
  restoreAttentionItem,
} from "@/lib/attention-dismiss-store";
import {
  attentionImpact,
  attentionStatusLabel,
  attentionWho,
  isQuietRelationship,
  sentenceCaseAction,
} from "@/lib/attention-focus";
import { DestructiveConfirmPanel } from "@/components/ui/destructive-confirm-panel";
import type { AttentionItem } from "@/types/attention-item";
import { sortAttentionItems } from "@/types/attention-item";
import { AttentionActionButtons } from "@/components/attention/attention-action-buttons";
import { ObjectTypeIcon, SeverityIcon } from "@/components/ui/smartcrm-icon";
import {
  WorkspaceTable,
  WorkspaceTableBody,
  WorkspaceTableBodyCell,
  WorkspaceTableBodyRow,
  WorkspaceTableHead,
  WorkspaceTableHeadCell,
  WorkspaceTableHeadRow,
} from "@/components/ui/workspace-table";

function formatDueDate(iso?: string): string {
  if (!iso) return "No date";
  return formatDate(new Date(iso));
}

function rowFact(item: AttentionItem): string {
  if (!isQuietRelationship(item.ruleId)) return item.recommendation;
  const [fact] = item.recommendation.split(". ");
  return fact ? `${fact}.` : item.recommendation;
}

/**
 * Table-based attention queue — standard across all SmartCRM workspaces.
 */
export function AttentionQueueTable({
  items,
  emptyMessage = "Nothing needs attention right now.",
  onDraftEmail,
  onVisibleCountChange,
  onItemDismissed,
  onDoVerb,
  onScheduleMeeting,
  userEmail,
  userDisplayName,
}: {
  items: AttentionItem[];
  emptyMessage?: string;
  onDraftEmail?: (item: AttentionItem) => void;
  /** Fires when the visible (non-dismissed) count changes — keep panel badges honest. */
  onVisibleCountChange?: (count: number) => void;
  onItemDismissed?: (item: AttentionItem) => void;
  onDoVerb?: (item: AttentionItem) => void;
  onScheduleMeeting?: (item: AttentionItem) => void;
  userEmail?: string;
  userDisplayName?: string;
}) {
  const [dismissTick, setDismissTick] = useState(0);
  const [hydrated, setHydrated] = useState(false);
  const [pendingDismiss, setPendingDismiss] = useState<AttentionItem | null>(null);
  const [setAside, setSetAside] = useState<AttentionItem | null>(null);
  const [setAsideSaved, setSetAsideSaved] = useState(true);
  const [pendingBatch, setPendingBatch] = useState(false);
  const [batchAside, setBatchAside] = useState<AttentionItem[] | null>(null);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate client-only dismissal state after mount
  useEffect(() => setHydrated(true), []);

  const visible = useMemo(() => {
    void dismissTick;
    const sorted = sortAttentionItems(items);
    return hydrated ? filterDismissedAttentionItems(sorted) : sorted;
  }, [items, dismissTick, hydrated]);

  useEffect(() => {
    onVisibleCountChange?.(visible.length);
  }, [visible.length, onVisibleCountChange]);

  const handleNoAction = useCallback((item: AttentionItem) => {
    setPendingDismiss(item);
  }, []);

  const confirmDismiss = useCallback(() => {
    if (!pendingDismiss) return;
    const item = pendingDismiss;
    dismissAttentionItem(item.id);
    setSetAside(item);
    setSetAsideSaved(true);
    setDismissTick((value) => value + 1);
    onItemDismissed?.(item);
    setPendingDismiss(null);
    void persistAttentionSetAside(item.id, {
      email: userEmail,
      displayName: userDisplayName,
    }).then(setSetAsideSaved);
  }, [onItemDismissed, pendingDismiss, userDisplayName, userEmail]);

  const confirmBatch = useCallback(() => {
    const cooling = visible.filter((item) => isQuietRelationship(item.ruleId));
    for (const item of cooling) {
      dismissAttentionItem(item.id);
      onItemDismissed?.(item);
      void persistAttentionSetAside(item.id, {
        email: userEmail,
        displayName: userDisplayName,
      });
    }
    setBatchAside(cooling);
    setSetAside(null);
    setPendingBatch(false);
    setDismissTick((value) => value + 1);
  }, [onItemDismissed, userDisplayName, userEmail, visible]);

  const undoDismiss = useCallback(() => {
    const ids = batchAside?.map((item) => item.id) ?? (setAside ? [setAside.id] : []);
    for (const id of ids) {
      restoreAttentionItem(id);
      void forgetAttentionSetAside(id, userEmail);
    }
    setDismissTick((value) => value + 1);
    setSetAside(null);
    setBatchAside(null);
  }, [batchAside, setAside, userEmail]);

  if (visible.length === 0 && !setAside && !batchAside) {
    return <p className="text-sm text-carbon-blue/65">{emptyMessage}</p>;
  }

  return (
    <div className="flex min-w-0 flex-col gap-3 overflow-x-auto">
      {visible.filter((item) => isQuietRelationship(item.ruleId)).length >= 2 ? (
        <button
          type="button"
          onClick={() => setPendingBatch(true)}
          className="self-start text-[13px] font-semibold text-carbon-blue hover:text-upcycle-orange"
        >
          Set aside{" "}
          {visible.filter((item) => isQuietRelationship(item.ruleId)).length} quiet
          relationships
        </button>
      ) : null}
      {batchAside && batchAside.length > 0 ? (
        <p className="text-[13px] text-carbon-blue/70" role="status">
          Set aside {batchAside.length} quiet relationships.{" "}
          <button
            type="button"
            onClick={undoDismiss}
            className="font-semibold text-carbon-blue hover:text-upcycle-orange"
          >
            Undo
          </button>
        </p>
      ) : null}
      {setAside ? (
        <p className="text-[13px] text-carbon-blue/70" role="status">
          Set aside {attentionWho(setAside).label}.{" "}
          {setAsideSaved
            ? "It stays off your list in SmartCRM. "
            : "Saved on this browser. It could not be saved for your other browsers. "}
          <button
            type="button"
            onClick={undoDismiss}
            className="font-semibold text-carbon-blue hover:text-upcycle-orange"
          >
            Undo
          </button>
        </p>
      ) : null}
      {pendingDismiss ? (
        <DestructiveConfirmPanel
          asDialog
          title={`Set aside ${attentionWho(pendingDismiss).label}?`}
          message="It leaves this list. Undo brings it back."
          confirmLabel="Set aside"
          busyLabel="Setting aside…"
          tone="neutral"
          onConfirm={confirmDismiss}
          onCancel={() => setPendingDismiss(null)}
        />
      ) : null}
      {pendingBatch ? (
        <DestructiveConfirmPanel
          asDialog
          title="Set aside the quiet relationships?"
          message="They leave this list. Undo brings them back."
          confirmLabel="Set aside"
          busyLabel="Setting aside…"
          tone="neutral"
          onConfirm={confirmBatch}
          onCancel={() => setPendingBatch(false)}
        />
      ) : null}
    <WorkspaceTable>
      <colgroup>
        <col className="w-[9%]" />
        <col className="w-[16%]" />
        <col className="w-[22%]" />
        <col className="w-[16%]" />
        <col className="w-[18%]" />
        <col className="w-[9%]" />
        <col className="w-[10%]" />
      </colgroup>
      <WorkspaceTableHead>
        <WorkspaceTableHeadRow>
          <WorkspaceTableHeadCell>Status</WorkspaceTableHeadCell>
          <WorkspaceTableHeadCell>Who</WorkspaceTableHeadCell>
          <WorkspaceTableHeadCell>Do this</WorkspaceTableHeadCell>
          <WorkspaceTableHeadCell>What happened</WorkspaceTableHeadCell>
          <WorkspaceTableHeadCell>What to do next</WorkspaceTableHeadCell>
          <WorkspaceTableHeadCell>Due date</WorkspaceTableHeadCell>
          <WorkspaceTableHeadCell>Owner</WorkspaceTableHeadCell>
        </WorkspaceTableHeadRow>
      </WorkspaceTableHead>
      <WorkspaceTableBody>
        {visible.map((item) => {
          const actions = resolveAttentionActions(item);
          const verb = item.suggestedAiAction.toLowerCase();
          const alternates = onDoVerb
            ? actions.filter((action) => {
                const label = action.label.toLowerCase();
                return !verb.includes(label) && !label.includes(verb);
              })
            : actions;

          return (
            <WorkspaceTableBodyRow key={item.id}>
              <WorkspaceTableBodyCell>
                <span className="inline-flex min-w-0 items-center gap-1.5 text-[13px] font-medium text-carbon-blue">
                  {isQuietRelationship(item.ruleId) ? null : (
                    <span aria-hidden>
                      <SeverityIcon severity={item.severity} size="sm" />
                    </span>
                  )}
                  <span className="truncate">{attentionStatusLabel(item)}</span>
                </span>
              </WorkspaceTableBodyCell>
              <WorkspaceTableBodyCell>
                <div className="flex min-w-0 items-start gap-1.5">
                  <ObjectTypeIcon objectType={item.objectType} />
                  <span className="sr-only">{item.objectType}</span>
                  <Link
                    href={item.href}
                    className="min-w-0 flex-1 whitespace-normal font-semibold text-carbon-blue hover:text-upcycle-orange"
                  >
                    {attentionWho(item).person ?? attentionWho(item).label}
                  </Link>
                </div>
                {attentionWho(item).person && attentionWho(item).company ? (
                  <p className="mt-0.5 whitespace-normal text-[13px] text-carbon-blue/70">
                    {attentionWho(item).company}
                  </p>
                ) : null}
                {isQuietRelationship(item.ruleId) ? null : (
                  <p className="mt-1 border-l-2 border-carbon-blue/10 pl-3 text-[12px] leading-relaxed text-carbon-blue/55">
                    {attentionImpact(item)}
                  </p>
                )}
              </WorkspaceTableBodyCell>
              <WorkspaceTableBodyCell className="overflow-visible">
                {onDoVerb ? (
                  <div className="flex flex-col items-start gap-1.5">
                    <button
                      type="button"
                      data-row-verb
                      onClick={() => onDoVerb(item)}
                      className="inline-flex min-h-8 max-w-full items-center whitespace-normal rounded-md border border-carbon-blue/20 bg-white px-2.5 py-1.5 text-left text-[13px] font-semibold leading-snug text-carbon-blue focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-upcycle-orange active:scale-[0.98]"
                    >
                      {sentenceCaseAction(item.suggestedAiAction)}
                    </button>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <button
                        type="button"
                        onClick={() => handleNoAction(item)}
                        className="inline-flex min-h-8 items-center rounded-md text-[13px] font-semibold text-carbon-blue/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-upcycle-orange"
                      >
                        Set aside
                      </button>
                      {alternates.length > 0 ? (
                        <AttentionActionButtons
                          actions={alternates}
                          attentionItem={item}
                          onDraftEmail={onDraftEmail}
                          onDoVerb={onDoVerb}
                          onScheduleMeeting={onScheduleMeeting}
                          menuLabel="Other"
                        />
                      ) : null}
                    </div>
                  </div>
                ) : (
                  <AttentionActionButtons
                    actions={actions}
                    attentionItem={item}
                    onDraftEmail={onDraftEmail}
                    onDoVerb={onDoVerb}
                    onNoAction={handleNoAction}
                    onScheduleMeeting={onScheduleMeeting}
                    compact
                  />
                )}
              </WorkspaceTableBodyCell>
              <WorkspaceTableBodyCell>
                <p className="line-clamp-2 text-[13px] leading-snug text-carbon-blue/80">
                  {rowFact(item)}
                </p>
              </WorkspaceTableBodyCell>
              <WorkspaceTableBodyCell>
                <p className="text-[13px] font-medium leading-snug text-carbon-blue">
                  {sentenceCaseAction(item.suggestedAiAction)}
                </p>
              </WorkspaceTableBodyCell>
              <WorkspaceTableBodyCell className="tabular-nums text-carbon-blue/65">
                {formatDueDate(item.dueDate)}
              </WorkspaceTableBodyCell>
              <WorkspaceTableBodyCell
                className={
                  item.ownerLabel
                    ? "whitespace-normal text-carbon-blue"
                    : "whitespace-normal text-carbon-blue/65"
                }
              >
                {item.ownerLabel ?? "Unassigned"}
              </WorkspaceTableBodyCell>
            </WorkspaceTableBodyRow>
          );
        })}
      </WorkspaceTableBody>
    </WorkspaceTable>
    </div>
  );
}
