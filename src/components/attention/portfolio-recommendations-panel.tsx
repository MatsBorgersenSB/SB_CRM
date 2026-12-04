"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import type { NextBestActionWithCompany } from "@/lib/next-best-action-engine";
import {
  filterOpenPortfolioRecommendations,
  portfolioRecommendationKey,
  PORTFOLIO_DECISION_NOTE_MIN,
  savePortfolioRecommendationDecision,
  type PortfolioRecommendationDecision,
} from "@/lib/portfolio-recommendation-decisions";
import { company360Href } from "@/types/company-360";
import { RELATIONSHIP_CLASSIFY_ROLES, type CompanyType } from "@/types/company-type";

/**
 * Focus → Portfolio recommendations — Yes / No with comment.
 * System recommends; user decides. No requires a short note (learning).
 */
export function PortfolioRecommendationsPanel({
  recommendations,
  limit = 4,
}: {
  recommendations: NextBestActionWithCompany[];
  limit?: number;
}) {
  const router = useRouter();
  const hydrated = useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false,
  );
  const [tick, setTick] = useState(0);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [pendingDecision, setPendingDecision] =
    useState<PortfolioRecommendationDecision | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [classifying, setClassifying] = useState<string | null>(null);

  const openItems = useMemo(() => {
    void tick;
    const rows = recommendations.slice(0, Math.max(limit * 2, limit));
    const filtered = hydrated ? filterOpenPortfolioRecommendations(rows) : rows;
    return filtered.slice(0, limit);
  }, [recommendations, limit, hydrated, tick]);

  if (openItems.length === 0) {
    return (
      <p className="text-sm text-carbon-blue/65">
        No open portfolio recommendations — you have decided what matters for now.
      </p>
    );
  }

  const beginDecision = (
    key: string,
    decision: PortfolioRecommendationDecision,
  ) => {
    setActiveKey(key);
    setPendingDecision(decision);
    setNote("");
    setError(null);
  };

  const chooseRole = async (item: NextBestActionWithCompany, role: CompanyType) => {
    const key = portfolioRecommendationKey(item.companyId, item.ruleId);
    setClassifying(key);
    setError(null);
    try {
      const response = await fetch(`/api/companies/${encodeURIComponent(item.companyId)}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ CompanyTypes: [role] }),
      });
      if (!response.ok) throw new Error("Could not save the role.");
      savePortfolioRecommendationDecision({
        key,
        decision: "yes",
        note: role,
        companyId: item.companyId,
        action: item.action,
      });
      setTick((value) => value + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the role.");
    } finally {
      setClassifying(null);
    }
  };

  const confirm = (item: NextBestActionWithCompany) => {
    if (!pendingDecision) return;
    const key = portfolioRecommendationKey(item.companyId, item.ruleId);
    setError(null);
    try {
      savePortfolioRecommendationDecision({
        key,
        decision: pendingDecision,
        note,
        companyId: item.companyId,
        action: item.action,
      });
      setActiveKey(null);
      setPendingDecision(null);
      setNote("");
      setTick((value) => value + 1);
      if (pendingDecision === "yes") {
        router.push(company360Href(item.companyId));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save your decision.");
    }
  };

  return (
    <ul className="space-y-2">
      {openItems.map((item) => {
        const key = portfolioRecommendationKey(item.companyId, item.ruleId);
        const expanded = activeKey === key && pendingDecision !== null;
        const trimmed = note.trim();
        const canConfirm =
          pendingDecision === "yes" ||
          (pendingDecision === "no" && trimmed.length >= PORTFOLIO_DECISION_NOTE_MIN);

        return (
          <li
            key={key}
            className="border border-carbon-blue/8 bg-white px-3 py-2.5"
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-carbon-blue">{item.action}</p>
                <p className="mt-0.5 text-[13px] text-carbon-blue/55">
                  {item.companyName}
                  {item.reason ? (
                    <span className="text-carbon-blue/60"> — {item.reason}</span>
                  ) : null}
                </p>
              </div>

              {!expanded ? (
                <div className="flex shrink-0 flex-wrap gap-2">
                  {item.ruleId === "classify_relationship" ? (
                    RELATIONSHIP_CLASSIFY_ROLES.map((role) => (
                      <button
                        key={role}
                        type="button"
                        disabled={classifying === key}
                        onClick={() => void chooseRole(item, role)}
                        className="rounded-md border border-carbon-blue/20 bg-white px-2.5 py-1 text-[13px] font-semibold text-carbon-blue disabled:opacity-50"
                      >
                        {role}
                      </button>
                    ))
                  ) : (
                    <button
                      type="button"
                      onClick={() => beginDecision(key, "yes")}
                      className="rounded-md border border-carbon-blue/20 bg-white px-2.5 py-1 text-[13px] font-semibold text-carbon-blue"
                    >
                      Yes
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => beginDecision(key, "no")}
                    className="rounded-md border border-carbon-blue/20 bg-white px-2.5 py-1 text-[13px] font-semibold text-carbon-blue/70"
                  >
                    Set aside
                  </button>
                </div>
              ) : null}
            </div>

            {expanded ? (
              <div className="mt-3 border-t border-carbon-blue/8 pt-3">
                <p className="mb-2 text-[12px] font-medium text-carbon-blue/70">
                  {pendingDecision === "yes"
                    ? "Yes opens this company so you can act on the recommendation."
                    : "Set aside tells SmartCRM why it should stop suggesting this."}
                </p>
                <label className="block">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/60">
                    Comment{pendingDecision === "no" ? " (required)" : " (optional)"}
                  </span>
                  <textarea
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    rows={2}
                    autoFocus
                    placeholder={
                      pendingDecision === "no"
                        ? 'e.g. "Not a sales target" or "Already handled"'
                        : 'e.g. "Calling them this afternoon"'
                    }
                    className="mt-1.5 w-full resize-none border border-carbon-blue/12 bg-white px-2.5 py-2 text-[13px] text-carbon-blue placeholder:text-carbon-blue/50 focus:border-upcycle-orange/50 focus:outline-none"
                  />
                  {pendingDecision === "no" ? (
                    <span className="mt-1 block text-[10px] text-carbon-blue/60">
                      At least {PORTFOLIO_DECISION_NOTE_MIN} characters
                      {trimmed.length > 0 ? ` · ${trimmed.length}` : ""}
                    </span>
                  ) : null}
                </label>

                {error ? (
                  <p className="mt-2 text-[12px] text-thermal-red">{error}</p>
                ) : null}

                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={!canConfirm}
                    onClick={() => confirm(item)}
                    className={`border px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider disabled:opacity-40 ${
                      pendingDecision === "yes"
                        ? "border-upcycle-orange bg-upcycle-orange text-white"
                        : "border-carbon-blue/20 bg-white text-carbon-blue/70"
                    }`}
                  >
                    {pendingDecision === "yes" ? "Confirm yes" : "Set aside"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveKey(null);
                      setPendingDecision(null);
                      setNote("");
                      setError(null);
                    }}
                    className="px-2 py-1.5 text-[11px] font-semibold text-carbon-blue/65 hover:text-carbon-blue"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
