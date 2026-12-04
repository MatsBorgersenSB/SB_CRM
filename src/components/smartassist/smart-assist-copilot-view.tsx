"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronRight, X } from "lucide-react";
import { executeCoPilotProposal } from "@/lib/smartassist-copilot-client";
import { dismissCoPilotProposalWithReason } from "@/lib/smartassist-copilot-store";
import { COPILOT_DISMISS_NOTE_MIN } from "@/lib/smartassist-copilot-dismiss-constants";
import { proposalAsBusinessImpact } from "@/lib/smart-assist-conversation-engine";
import { sentenceCaseAction } from "@/lib/attention-focus";
import { RELATIONSHIP_CLASSIFY_ROLES, type CompanyType } from "@/types/company-type";
import { BusinessImpactCard } from "@/components/smartassist/business-impact-card";
import { useAuth } from "@/context/auth-context";
import type {
  CoPilotActionProposal,
  CoPilotExecuteResult,
} from "@/types/smartassist-copilot";

function severityBorder(severity: CoPilotActionProposal["severity"]): string {
  switch (severity) {
    case "urgent":
      return "border-thermal-red/25 bg-thermal-red/[0.04]";
    case "needs_attention":
      return "border-upcycle-orange/25 bg-upcycle-orange/[0.03]";
    default:
      return "border-carbon-blue/10 bg-carbon-blue/[0.02]";
  }
}

function DismissReasonDialog({
  proposalTitle,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  proposalTitle: string;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (note: string) => void;
}) {
  const [note, setNote] = useState("");
  const trimmed = note.trim();
  const canConfirm = trimmed.length >= COPILOT_DISMISS_NOTE_MIN && !busy;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onCancel]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-carbon-blue/40 p-4 backdrop-blur-[2px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="copilot-dismiss-title"
        className="w-full max-w-sm border border-carbon-blue/10 bg-white shadow-xl"
      >
        <div className="border-b border-carbon-blue/8 px-4 py-3">
          <p
            id="copilot-dismiss-title"
            className="text-sm font-semibold text-carbon-blue"
          >
            Set aside this recommendation
          </p>
          <p className="mt-1 text-[12px] leading-relaxed text-carbon-blue/55">
            Why should SmartCRM stop suggesting this? Your note is saved so we
            do not ask again.
          </p>
        </div>

        <div className="space-y-3 px-4 py-4">
          <p className="text-[11px] font-medium text-carbon-blue/70">
            {proposalTitle}
          </p>
          <label className="block">
            <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/60">
              Reason
            </span>
            <textarea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              rows={3}
              autoFocus
              placeholder='e.g. "This is just a supplier"'
              className="mt-1.5 w-full resize-none border border-carbon-blue/12 bg-white px-2.5 py-2 text-[13px] text-carbon-blue placeholder:text-carbon-blue/50 focus:border-upcycle-orange/50 focus:outline-none"
            />
            <span className="mt-1 block text-[10px] text-carbon-blue/60">
              At least {COPILOT_DISMISS_NOTE_MIN} characters
              {trimmed.length > 0 ? ` · ${trimmed.length}` : ""}
            </span>
          </label>

          {error ? <p className="text-[13px] text-thermal-red">{error}</p> : null}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-carbon-blue/8 px-4 py-3">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-md border border-carbon-blue/12 px-2.5 py-1 text-[11px] font-semibold text-carbon-blue/55 transition-colors hover:bg-carbon-blue/[0.03] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canConfirm}
            onClick={() => onConfirm(trimmed)}
            className="rounded-md bg-carbon-blue px-2.5 py-1 text-[11px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {busy ? "Saving…" : "Set aside"}
          </button>
        </div>
      </div>
    </div>
  );
}

async function classifyAs(
  proposal: CoPilotActionProposal,
  role: CompanyType,
  setBusy: (value: boolean) => void,
  setError: (value: string | null) => void,
  onHandled: (id: string) => void,
) {
  if (!proposal.companyId) return;
  setBusy(true);
  setError(null);
  try {
    const response = await fetch(`/api/companies/${encodeURIComponent(proposal.companyId)}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ CompanyTypes: [role] }),
    });
    if (!response.ok) {
      throw new Error("Could not save the role.");
    }
    onHandled(proposal.id);
  } catch (err) {
    setError(err instanceof Error ? err.message : "Could not save the role.");
  } finally {
    setBusy(false);
  }
}

function CoPilotProposalCard({
  proposal,
  onHandled,
  onNavigate,
}: {
  proposal: CoPilotActionProposal;
  onHandled: (id: string) => void;
  onNavigate: () => void;
  primary?: boolean;
}) {
  const router = useRouter();
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<CoPilotExecuteResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [dismissOpen, setDismissOpen] = useState(false);
  const [dismissError, setDismissError] = useState<string | null>(null);
  const [dismissBusy, setDismissBusy] = useState(false);
  const businessImpact = proposalAsBusinessImpact(
    proposal,
    proposal.severity === "urgent" ? 75 : 55,
  );

  const handleApprove = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await executeCoPilotProposal(proposal);
      setFeedback(result);
      onHandled(proposal.id);
      if (result.mode === "navigate") {
        onNavigate();
        router.push(result.href);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not apply recommendation.");
    } finally {
      setBusy(false);
    }
  }, [proposal, onHandled, onNavigate, router]);

  const handleConfirmDismiss = useCallback(
    async (note: string) => {
      setDismissBusy(true);
      setDismissError(null);
      try {
        await dismissCoPilotProposalWithReason({
          proposal,
          note,
          userEmail: user.email,
          userDisplayName: user.displayName,
        });
        setDismissOpen(false);
        onHandled(proposal.id);
      } catch (err) {
        setDismissError(
          err instanceof Error ? err.message : "Could not save dismissal.",
        );
      } finally {
        setDismissBusy(false);
      }
    },
    [proposal, onHandled, user.email, user.displayName],
  );

  if (feedback?.mode === "applied") {
    return (
      <div className="border border-emerald-500/30 bg-emerald-500/12 px-3 py-2.5">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">Applied</p>
        <p className="mt-0.5 text-[13px] text-carbon-blue/70">{feedback.message}</p>
        <p className="mt-1 text-[12px] text-carbon-blue/55">
          This write stays in SmartCRM.{" "}
          <a href={proposal.href || "/activities"} className="font-semibold text-carbon-blue">
            Open the record
          </a>
        </p>
      </div>
    );
  }

  return (
    <>
      <article
        className={`border px-3 py-2.5 ${severityBorder(proposal.severity)}`}
      >
        <BusinessImpactCard
          recommendation={{
            ...businessImpact,
            recommendedAction: sentenceCaseAction(businessImpact.recommendedAction),
          }}
          compact
        />
        {proposal.kind === "classify_company" && proposal.companyId ? (
          <div className="mt-2 flex flex-wrap gap-2">
            {RELATIONSHIP_CLASSIFY_ROLES.map((role) => (
              <button
                key={role}
                type="button"
                disabled={busy}
                onClick={() => void classifyAs(proposal, role, setBusy, setError, onHandled)}
                className="rounded-md border border-carbon-blue/20 bg-white px-2.5 py-1 text-[13px] font-semibold text-carbon-blue disabled:opacity-50"
              >
                {role}
              </button>
            ))}
          </div>
        ) : null}

        {error ? (
          <p className="mt-2 text-[13px] text-thermal-red">{error}</p>
        ) : null}

        {confirming && proposal.kind !== "classify_company" ? (
          <p className="mt-2 text-[13px] leading-relaxed text-carbon-blue">
            Approve will {sentenceCaseAction(proposal.title).replace(/^./, (letter) => letter.toLowerCase())}.
          </p>
        ) : null}

        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {proposal.kind === "classify_company" ? null : (
          <button
            type="button"
            disabled={busy || dismissBusy}
            onClick={() => {
              if (!confirming) {
                setConfirming(true);
                return;
              }
              void handleApprove();
            }}
            className="inline-flex items-center gap-1 rounded-md border border-carbon-blue/20 bg-white px-2.5 py-1 text-[13px] font-semibold text-carbon-blue disabled:opacity-50"
          >
            <Check className="size-3" strokeWidth={2.5} />
            {busy ? "Applying…" : "Approve"}
          </button>
          )}
          {confirming ? (
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="text-[13px] font-semibold text-carbon-blue/60"
            >
              Cancel
            </button>
          ) : null}
          <button
            type="button"
            disabled={busy || dismissBusy}
            onClick={() => {
              setDismissError(null);
              setDismissOpen(true);
            }}
            className="inline-flex items-center gap-1 rounded-md border border-carbon-blue/12 px-2.5 py-1 text-[11px] font-semibold text-carbon-blue/55 transition-colors hover:bg-carbon-blue/[0.03] disabled:opacity-50"
          >
            <X className="size-3" strokeWidth={2.5} />
            Set aside
          </button>
          {proposal.href ? (
            <button
              type="button"
              onClick={() => {
                onNavigate();
                router.push(proposal.href!);
              }}
              className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-carbon-blue/65 hover:text-carbon-blue"
            >
              Review
              <ChevronRight className="size-3" strokeWidth={2} />
            </button>
          ) : null}
        </div>
      </article>

      {dismissOpen ? (
        <DismissReasonDialog
          proposalTitle={proposal.title}
          busy={dismissBusy}
          error={dismissError}
          onCancel={() => setDismissOpen(false)}
          onConfirm={(note) => void handleConfirmDismiss(note)}
        />
      ) : null}
    </>
  );
}

export function SmartAssistCopilotPanel({
  proposals,
  onRefresh: _onRefresh,
  onNavigate,
  hideHeading = false,
}: {
  proposals: CoPilotActionProposal[];
  onRefresh: () => void;
  onNavigate: () => void;
  hideHeading?: boolean;
}) {
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());

  const visible = proposals.filter((proposal) => !hiddenIds.has(proposal.id));

  const handleHandled = useCallback((id: string) => {
    setHiddenIds((prev) => new Set(prev).add(id));
  }, []);

  if (visible.length === 0) return null;

  return (
    <section className="mb-4">
      {hideHeading ? null : (
      <div className="mb-2">
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/60">
          Ready for you to approve
        </p>
      </div>
      )}

      <div className="space-y-2">
        {visible.map((proposal, index) => (
          <CoPilotProposalCard
            key={proposal.id}
            proposal={proposal}
            onHandled={handleHandled}
            onNavigate={onNavigate}
            primary={index === 0}
          />
        ))}
      </div>

    </section>
  );
}
