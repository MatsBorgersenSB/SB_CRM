"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { CompleteCommitmentCard } from "@/components/commitments/complete-commitment-card";
import { TaskAssigneeSelect } from "@/components/activities/task-assignee-select";
import { StoredMailEvidence } from "@/components/attention/stored-mail-evidence";
import { DestructiveConfirmPanel } from "@/components/ui/destructive-confirm-panel";
import { completeCommitmentInPlace } from "@/lib/complete-commitment-client";
import {
  dismissAttentionItem,
  persistAttentionSetAside,
} from "@/lib/attention-dismiss-store";
import { COPILOT_DISMISS_NOTE_MIN } from "@/lib/smartassist-copilot-dismiss-constants";
import { mergeStandardBioUserOptions } from "@/lib/standard-bio-users";
import { syncActivityUpdate } from "@/lib/sync-activity";
import type { Activity } from "@/types/activity";
import type { AttentionItem } from "@/types/attention-item";
import type { SharePointPerson } from "@/types/company";
import type { StandardBioUserRecord } from "@/types/user-access";

export function CommitmentClosePanel({
  item,
  activity,
  assignableUsers = [],
  leadAction = false,
  onClosed,
}: {
  item: AttentionItem;
  activity?: Activity;
  assignableUsers?: StandardBioUserRecord[];
  leadAction?: boolean;
  onClosed?: () => void;
}) {
  const router = useRouter();
  const [handoffError, setHandoffError] = useState<string | null>(null);
  const [handingOff, setHandingOff] = useState(false);
  const [pendingCancel, setPendingCancel] = useState(false);
  const [cancelNote, setCancelNote] = useState("");
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const options = useMemo(
    () => mergeStandardBioUserOptions(assignableUsers),
    [assignableUsers],
  );
  const owner = activity?.ActivityOwner ?? null;

  const refresh = () => {
    onClosed?.();
    router.refresh();
  };

  const confirmCancel = async () => {
    const note = cancelNote.trim();
    if (note.length < COPILOT_DISMISS_NOTE_MIN) return;
    setCancelError(null);
    setCancelBusy(true);
    try {
      await completeCommitmentInPlace({
        activityId: item.sourceObjectId,
        outcomeNote: note,
        mode: "cancel",
      });
      dismissAttentionItem(item.id);
      await persistAttentionSetAside(item.id, { note });
      setPendingCancel(false);
      setCancelNote("");
      refresh();
    } catch (error) {
      setCancelError(
        error instanceof Error ? error.message : "Could not cancel further actions.",
      );
    } finally {
      setCancelBusy(false);
    }
  };

  const handOff = async (next: SharePointPerson) => {
    setHandoffError(null);
    setHandingOff(true);
    try {
      await syncActivityUpdate(item.sourceObjectId, { ActivityOwner: next });
      refresh();
    } catch (error) {
      setHandoffError(
        error instanceof Error ? error.message : "Could not hand this commitment off.",
      );
    } finally {
      setHandingOff(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <p className="text-[13px] font-semibold leading-snug text-carbon-blue">
        {item.sourceObjectName}
      </p>
      {item.storedMail ? (
        <StoredMailEvidence mail={item.storedMail} />
      ) : (
        <p className="text-[13px] text-carbon-blue/65">
          No stored mail is linked to this commitment.
        </p>
      )}
      <CompleteCommitmentCard
        commitment={{
          activityId: item.sourceObjectId,
          title: item.sourceObjectName,
          dueDate: item.dueDate ?? "",
          overdue: item.ruleId === "overdue_followup",
        }}
        hideDismiss
        completeLabel="Mark done"
        rescheduleLabel="Move"
        completeButtonProps={leadAction ? { "data-today-action": true } : undefined}
        onCompleted={refresh}
        onRescheduled={() => refresh()}
      />
      {options.length > 0 ? (
        <TaskAssigneeSelect
          value={owner}
          onChange={(next) => void handOff(next)}
          options={options}
          disabled={handingOff}
          label="Hand off"
          compact
        />
      ) : null}
      {handoffError ? (
        <p className="text-[12px] text-thermal-red">{handoffError}</p>
      ) : null}
      <button
        type="button"
        onClick={() => {
          setCancelError(null);
          setPendingCancel(true);
        }}
        className="self-start text-[13px] font-semibold text-carbon-blue/70 hover:text-carbon-blue"
      >
        Cancel
      </button>
      {pendingCancel ? (
        <DestructiveConfirmPanel
          asDialog
          title="Cancel further actions on this promise?"
          message="This stops the promise. Say why."
          confirmLabel="Cancel further actions"
          busyLabel="Cancelling…"
          abortLabel="Keep it"
          tone="neutral"
          loading={cancelBusy}
          comment={cancelNote}
          onCommentChange={setCancelNote}
          commentMinLength={COPILOT_DISMISS_NOTE_MIN}
          commentPlaceholder='e.g. "Already handled" or "No longer needed"'
          error={cancelError}
          onConfirm={confirmCancel}
          onCancel={() => {
            if (cancelBusy) return;
            setPendingCancel(false);
            setCancelNote("");
            setCancelError(null);
          }}
        />
      ) : null}
    </div>
  );
}
