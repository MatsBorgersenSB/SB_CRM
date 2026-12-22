"use client";

import { formatDate } from "@/lib/regional-format-preference";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { resolveAttentionActions } from "@/lib/attention-action-resolver";
import { readableMailText } from "@/lib/mail-preview-text";
import { AttentionIssueLink } from "@/components/attention/attention-issue-link";
import { CommitmentClosePanel } from "@/components/attention/commitment-close-panel";
import { completeCommitmentInPlace } from "@/lib/complete-commitment-client";
import { COPILOT_DISMISS_NOTE_MIN } from "@/lib/smartassist-copilot-dismiss-constants";
import { syncActivityUpdate } from "@/lib/sync-activity";
import type { ActionStatus, Activity } from "@/types/activity";
import type { StandardBioUserRecord } from "@/types/user-access";
import {
  dismissAttentionItem,
  filterDismissedAttentionItems,
  forgetAttentionSetAside,
  persistAttentionSetAside,
  restoreAttentionItem,
} from "@/lib/attention-dismiss-store";
import {
  attentionDoLabel,
  attentionImpact,
  attentionStatusLabel,
  attentionWho,
  humanizeAttentionFact,
  isCommitmentItem,
  isQuietRelationship,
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
  const stored = readableMailText(item.storedMail?.bodyPreview);
  if (stored) return stored;
  const fact = humanizeAttentionFact(item.recommendation);
  if (!isQuietRelationship(item)) return fact;
  const [first] = fact.replace(/\.$/, "").split(". ");
  return first ? `${first}.` : fact;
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
  activities = [],
  assignableUsers = [],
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
  activities?: Activity[];
  assignableUsers?: StandardBioUserRecord[];
}) {
  const [dismissTick, setDismissTick] = useState(0);
  const [hydrated, setHydrated] = useState(false);
  const [pendingDismiss, setPendingDismiss] = useState<AttentionItem | null>(null);
  const [setAside, setSetAside] = useState<AttentionItem | null>(null);
  const [setAsideSaved, setSetAsideSaved] = useState(true);
  const [pendingBatch, setPendingBatch] = useState(false);
  const [batchAside, setBatchAside] = useState<AttentionItem[] | null>(null);
  const [openCommitmentId, setOpenCommitmentId] = useState<string | null>(null);
  const [voidNote, setVoidNote] = useState("");
  const [voidBusy, setVoidBusy] = useState(false);
  const [voidError, setVoidError] = useState<string | null>(null);
  const [cancelledCommitment, setCancelledCommitment] = useState<{
    activityId: string;
    previousStatus: ActionStatus;
  } | null>(null);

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

  const closeVoidDialog = useCallback(() => {
    if (voidBusy) return;
    setPendingDismiss(null);
    setPendingBatch(false);
    setVoidNote("");
    setVoidError(null);
  }, [voidBusy]);

  const handleNoAction = useCallback((item: AttentionItem) => {
    setVoidNote("");
    setVoidError(null);
    setPendingDismiss(item);
  }, []);

  const confirmDismiss = useCallback(async () => {
    if (!pendingDismiss) return;
    const note = voidNote.trim();
    if (note.length < COPILOT_DISMISS_NOTE_MIN) return;
    const item = pendingDismiss;
    setVoidBusy(true);
    setVoidError(null);
    try {
      if (isCommitmentItem(item)) {
        const activity = activities.find((row) => row.ActivityID === item.sourceObjectId);
        await completeCommitmentInPlace({
          activityId: item.sourceObjectId,
          outcomeNote: note,
          mode: "cancel",
        });
        setCancelledCommitment({
          activityId: item.sourceObjectId,
          previousStatus: activity?.ActionStatus ?? "Open",
        });
      } else {
        setCancelledCommitment(null);
      }
      dismissAttentionItem(item.id);
      setSetAside(item);
      setSetAsideSaved(true);
      setDismissTick((value) => value + 1);
      onItemDismissed?.(item);
      setOpenCommitmentId(null);
      setPendingDismiss(null);
      setVoidNote("");
      const saved = await persistAttentionSetAside(item.id, {
        email: userEmail,
        displayName: userDisplayName,
        note,
      });
      setSetAsideSaved(saved);
    } catch (error) {
      setVoidError(
        error instanceof Error ? error.message : "Could not cancel further actions.",
      );
    } finally {
      setVoidBusy(false);
    }
  }, [activities, onItemDismissed, pendingDismiss, userDisplayName, userEmail, voidNote]);

  const confirmBatch = useCallback(async () => {
    const note = voidNote.trim();
    if (note.length < COPILOT_DISMISS_NOTE_MIN) return;
    const cooling = visible.filter((item) => isQuietRelationship(item));
    setVoidBusy(true);
    setVoidError(null);
    try {
      for (const item of cooling) {
        dismissAttentionItem(item.id);
        onItemDismissed?.(item);
        void persistAttentionSetAside(item.id, {
          email: userEmail,
          displayName: userDisplayName,
          note,
        });
      }
      setBatchAside(cooling);
      setSetAside(null);
      setCancelledCommitment(null);
      setPendingBatch(false);
      setVoidNote("");
      setDismissTick((value) => value + 1);
    } finally {
      setVoidBusy(false);
    }
  }, [onItemDismissed, userDisplayName, userEmail, visible, voidNote]);

  const undoDismiss = useCallback(() => {
    const ids = batchAside?.map((item) => item.id) ?? (setAside ? [setAside.id] : []);
    for (const id of ids) {
      restoreAttentionItem(id);
      void forgetAttentionSetAside(id, userEmail);
    }
    if (cancelledCommitment) {
      void syncActivityUpdate(cancelledCommitment.activityId, {
        ActionStatus: cancelledCommitment.previousStatus,
        ActionRequired: true,
      });
      setCancelledCommitment(null);
    }
    setDismissTick((value) => value + 1);
    setSetAside(null);
    setBatchAside(null);
  }, [batchAside, cancelledCommitment, setAside, userEmail]);

  if (visible.length === 0 && !setAside && !batchAside) {
    return <p className="text-sm text-carbon-blue/65">{emptyMessage}</p>;
  }

  return (
    <div className="flex min-w-0 flex-col gap-3 overflow-x-auto">
      {visible.filter((item) => isQuietRelationship(item)).length >= 2 ? (
        <button
          type="button"
          onClick={() => setPendingBatch(true)}
          className="self-start text-[13px] font-semibold text-carbon-blue hover:text-upcycle-orange"
        >
          Cancel{" "}
          {visible.filter((item) => isQuietRelationship(item)).length} quiet
          relationships
        </button>
      ) : null}
      {batchAside && batchAside.length > 0 ? (
        <p className="text-[13px] text-carbon-blue/70" role="status">
          Cancelled {batchAside.length} quiet relationships.{" "}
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
          Cancelled further actions on {attentionWho(setAside).label}.{" "}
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
          title={`Cancel further actions on ${attentionWho(pendingDismiss).label}?`}
          message={
            isCommitmentItem(pendingDismiss)
              ? "This stops the promise. Say why. Undo brings it back."
              : "This stops further action on this item. Say why. Undo brings it back."
          }
          confirmLabel="Cancel further actions"
          busyLabel="Cancelling…"
          abortLabel="Keep it"
          tone="neutral"
          loading={voidBusy}
          comment={voidNote}
          onCommentChange={setVoidNote}
          commentMinLength={COPILOT_DISMISS_NOTE_MIN}
          commentPlaceholder='e.g. "Already handled" or "No longer needed"'
          error={voidError}
          onConfirm={confirmDismiss}
          onCancel={closeVoidDialog}
        />
      ) : null}
      {pendingBatch ? (
        <DestructiveConfirmPanel
          asDialog
          title="Cancel further actions on the quiet relationships?"
          message="They leave this list. Say why. Undo brings them back."
          confirmLabel="Cancel further actions"
          busyLabel="Cancelling…"
          abortLabel="Keep them"
          tone="neutral"
          loading={voidBusy}
          comment={voidNote}
          onCommentChange={setVoidNote}
          commentMinLength={COPILOT_DISMISS_NOTE_MIN}
          commentPlaceholder='e.g. "Not a sales target" or "Already in touch"'
          error={voidError}
          onConfirm={confirmBatch}
          onCancel={closeVoidDialog}
        />
      ) : null}
    <WorkspaceTable>
      <colgroup>
        <col className="w-[10%]" />
        <col className="w-[20%]" />
        <col className="w-[22%]" />
        <col className="w-[24%]" />
        <col className="w-[12%]" />
        <col className="w-[12%]" />
      </colgroup>
      <WorkspaceTableHead>
        <WorkspaceTableHeadRow>
          <WorkspaceTableHeadCell>Status</WorkspaceTableHeadCell>
          <WorkspaceTableHeadCell>Who</WorkspaceTableHeadCell>
          <WorkspaceTableHeadCell>Do this</WorkspaceTableHeadCell>
          <WorkspaceTableHeadCell>What happened</WorkspaceTableHeadCell>
          <WorkspaceTableHeadCell>Due date</WorkspaceTableHeadCell>
          <WorkspaceTableHeadCell>Owner</WorkspaceTableHeadCell>
        </WorkspaceTableHeadRow>
      </WorkspaceTableHead>
      <WorkspaceTableBody>
        {visible.map((item) => {
          const actions = resolveAttentionActions(item);
          const verb = item.suggestedAiAction.toLowerCase();
          const commitment = isCommitmentItem(item);
          const alternates = onDoVerb
            ? actions.filter((action) => {
                const label = action.label.toLowerCase();
                return !verb.includes(label) && !label.includes(verb);
              })
            : actions;
          const activity = activities.find((row) => row.ActivityID === item.sourceObjectId);

          return (
            <Fragment key={item.id}>
            <WorkspaceTableBodyRow>
              <WorkspaceTableBodyCell>
                <span className="inline-flex min-w-0 items-center gap-1.5 text-[13px] font-medium text-carbon-blue">
                  {isQuietRelationship(item) ? null : (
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
                {commitment ? (
                  <p className="mt-0.5 whitespace-normal text-[13px] text-carbon-blue/80">
                    {item.sourceObjectName}
                  </p>
                ) : null}
                {isQuietRelationship(item) ? null : (
                  <p className="mt-1 border-l-2 border-carbon-blue/10 pl-3 text-[12px] leading-relaxed text-carbon-blue/55">
                    {attentionImpact(item)}
                  </p>
                )}
              </WorkspaceTableBodyCell>
              <WorkspaceTableBodyCell className="overflow-visible">
                {commitment ? (
                  <div className="flex flex-col items-start gap-1.5">
                    <button
                      type="button"
                      data-row-verb
                      onClick={() =>
                        setOpenCommitmentId((current) => (current === item.id ? null : item.id))
                      }
                      className="inline-flex min-h-8 max-w-full items-center whitespace-normal rounded-md border border-carbon-blue/20 bg-white px-2.5 py-1.5 text-left text-[13px] font-semibold leading-snug text-carbon-blue focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-upcycle-orange active:scale-[0.98]"
                    >
                      Mark done
                    </button>
                    <button
                      type="button"
                      onClick={() => handleNoAction(item)}
                      className="inline-flex min-h-8 items-center rounded-md text-[13px] font-semibold text-carbon-blue/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-upcycle-orange"
                    >
                      Cancel
                    </button>
                  </div>
                ) : onDoVerb ? (
                  <div className="flex flex-col items-start gap-1.5">
                    <button
                      type="button"
                      data-row-verb
                      onClick={() => onDoVerb(item)}
                      className="inline-flex min-h-8 max-w-full items-center whitespace-normal rounded-md border border-carbon-blue/20 bg-white px-2.5 py-1.5 text-left text-[13px] font-semibold leading-snug text-carbon-blue focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-upcycle-orange active:scale-[0.98]"
                    >
                      {attentionDoLabel(item)}
                    </button>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <button
                        type="button"
                        onClick={() => handleNoAction(item)}
                        className="inline-flex min-h-8 items-center rounded-md text-[13px] font-semibold text-carbon-blue/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-upcycle-orange"
                      >
                        Cancel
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
                <AttentionIssueLink
                  item={item}
                  className="line-clamp-2 text-[13px] leading-snug text-carbon-blue/80 hover:text-upcycle-orange"
                >
                  {rowFact(item)}
                </AttentionIssueLink>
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
                {item.ownerLabel && !/^role:/i.test(item.ownerLabel)
                  ? item.ownerLabel
                  : "Unassigned"}
              </WorkspaceTableBodyCell>
            </WorkspaceTableBodyRow>
            {commitment && openCommitmentId === item.id ? (
              <WorkspaceTableBodyRow>
                <WorkspaceTableBodyCell colSpan={6} className="bg-carbon-blue/[0.02]">
                  <CommitmentClosePanel
                    item={item}
                    activity={activity}
                    assignableUsers={assignableUsers}
                    onClosed={() => setOpenCommitmentId(null)}
                  />
                </WorkspaceTableBodyCell>
              </WorkspaceTableBodyRow>
            ) : null}
            </Fragment>
          );
        })}
      </WorkspaceTableBody>
    </WorkspaceTable>
    </div>
  );
}
