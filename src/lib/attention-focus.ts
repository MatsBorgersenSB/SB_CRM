import type { Activity } from "@/types/activity";
import type { AttentionItem, AttentionQueue } from "@/types/attention-item";
import { isFollowUpOpen } from "@/lib/activity-utils";
import {
  ATTENTION_SEVERITY_LABELS,
  flattenAttentionQueue,
  groupAttentionBySeverity,
  sortAttentionItems,
} from "@/types/attention-item";

/**
 * Today decides, it does not list. One row per company (or per object when there is
 * no company) — the most severe, earliest-due item leads. Every count shown on Today
 * is derived from this same set so the numbers can never disagree.
 */
export function dedupeAttentionByCompany(items: AttentionItem[]): AttentionItem[] {
  const picked = new Map<string, AttentionItem>();
  for (const item of sortAttentionItems(items)) {
    const key = item.companyId ?? item.sourceObjectId;
    const current = picked.get(key);
    if (!current) {
      picked.set(key, item);
      continue;
    }
    // A promise we made outranks a suggestion at the same severity.
    if (
      current.severity === item.severity &&
      !isCommitmentItem(current) &&
      isCommitmentItem(item)
    ) {
      picked.set(key, item);
    }
  }
  return sortAttentionItems([...picked.values()]);
}

/** Open follow-ups the user (or a colleague) committed to — not system suggestions. */
export function isCommitmentItem(item: Pick<AttentionItem, "ruleId">): boolean {
  return item.ruleId === "overdue_followup" || item.ruleId === "due_today";
}

export function dedupeQueueByCompany(queue: AttentionQueue): AttentionQueue {
  return groupAttentionBySeverity(
    dedupeAttentionByCompany(flattenAttentionQueue(queue, { includeHealthy: true })),
  );
}

/** Second line under the Today headline — only what the headline does not already say. */
export function attentionSummaryLine(queue: AttentionQueue): string | undefined {
  const urgent = queue.urgent.filter((row) => !isQuietRelationship(row)).length;
  const needs = queue.needs_attention.filter((row) => !isQuietRelationship(row)).length;
  const waiting = queue.waiting.length;
  const quiet = [...queue.urgent, ...queue.needs_attention, ...queue.waiting].filter((row) =>
    isQuietRelationship(row),
  ).length;
  const parts: string[] = [];
  const overdue = queue.urgent.filter((row) => row.ruleId === "overdue_followup").length;
  if (overdue > 0) {
    parts.push(`${overdue} ${overdue === 1 ? "is an overdue commitment" : "are overdue commitments"}`);
  }
  if (urgent > 0 && needs > 0) parts.push(`${needs} more need attention soon`);
  if ((urgent > 0 || needs > 0) && quiet > 0) {
    parts.push(
      quiet === 1 ? "1 relationship has gone quiet" : `${quiet} relationships have gone quiet`,
    );
  }
  if (waiting > 0) {
    parts.push(
      `${waiting} waiting on someone else`,
    );
  }
  return parts.length > 0 ? `${parts.join(" · ")}.` : undefined;
}

const UNKNOWN_RULES = new Set([
  "classify_relationship",
  "supplier_follow_through",
  "no_activity",
  "make_first_contact",
  "add_primary_contact",
]);

/** Missing facts and empty records — Companies work, not a Today decision. */
export function isUnknownAttention(item: Pick<AttentionItem, "ruleId">): boolean {
  return UNKNOWN_RULES.has(item.ruleId);
}

export function partitionTodayAttention(items: AttentionItem[]): {
  decisions: AttentionItem[];
  unknowns: AttentionItem[];
} {
  const decisions: AttentionItem[] = [];
  const unknowns: AttentionItem[] = [];
  for (const item of items) {
    if (isUnknownAttention(item)) unknowns.push(item);
    else decisions.push(item);
  }
  return { decisions, unknowns };
}

/** Strip engine scores and sentinel clocks from the sentence a person reads. */
export function humanizeAttentionFact(text: string): string {
  return text
    .replace(/\s*\(health \d+\/100\)/gi, "")
    .replace(/\bhealth score \d+\/100\b/gi, "the relationship")
    .replace(/\s*—\s*trust and health score at risk\.?/gi, " — keeping it protects our credibility.")
    .replace(/\s*Re-establish cadence before score drops further\.?/gi, "")
    .replace(/\bbefore health score erodes\.?/gi, "before the work slips")
    .replace(/\b999\+?\s*days without deal activity\b/gi, "no deal activity recorded")
    .replace(/\b999\+?\s*days\b/gi, "no recorded activity")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Visible verb. Names stay capitalized. */
export function attentionDoLabel(
  item: Pick<
    AttentionItem,
    "ruleId" | "suggestedAiAction" | "objectType" | "sourceObjectName" | "companyName"
  >,
): string {
  const who = attentionWho(item);
  const action = item.suggestedAiAction.trim();
  const lower = action.toLowerCase();
  if (item.ruleId === "recent_inbound_mail" || item.ruleId === "mail_filing_gap") {
    return sentenceCaseAction(action);
  }
  if (lower.includes("draft email") || lower.includes("send email")) {
    return who.person ? `Write to ${who.person}` : "Write the first email";
  }
  if (lower.includes("re-engage") || lower.includes("reengage")) return "Restart this deal";
  if (item.ruleId === "stalled_opportunity" || item.ruleId === "reengage_stalled_opportunity") {
    if (lower.includes("log first")) return "Log the first conversation";
    if (lower.includes("log next")) return "Log the next step";
  }
  if (lower.includes("schedule follow-up") || lower.includes("schedule follow up")) {
    return who.person ? `Call ${who.person}` : "Schedule a call";
  }
  if (item.ruleId === "create_new_opportunity" || lower.includes("create new opportunity")) {
    return "Decide if a deal should exist";
  }
  if (item.ruleId === "add_primary_contact" || lower.includes("add primary contact")) {
    return "Add a person";
  }
  if (lower.includes("log first interaction")) return "Log the first conversation";
  return sentenceCaseAction(action);
}

/** Cooling calls are quiet relationships, not decisions. */
export function isQuietRelationship(
  item: string | Pick<AttentionItem, "ruleId" | "recommendation">,
  recommendation?: string,
): boolean {
  const ruleId = typeof item === "string" ? item : item.ruleId;
  const text = typeof item === "string" ? recommendation : item.recommendation;
  if (ruleId === "no_recent_contact" || ruleId === "maintain_momentum") return true;
  if (/cooling/i.test(text ?? "") && /days ago|days since|last contact/i.test(text ?? "")) {
    return true;
  }
  if (ruleId !== "schedule_follow_up_call") return false;
  return /cooling|days ago|days since/i.test(text ?? "");
}

/** The word on the row. Quiet relationships are not urgent. */
export function attentionStatusLabel(
  item: Pick<AttentionItem, "ruleId" | "severity" | "recommendation">,
): string {
  if (isQuietRelationship(item)) return "Quiet";
  return ATTENTION_SEVERITY_LABELS[item.severity];
}

/** The sentence under the Today title. It names the order the rows actually use. */
export function attentionSortLine(items: AttentionItem[]): string {
  const quietUndated = items.some(
    (item) => isQuietRelationship(item) && !item.dueDate,
  );
  const commitment = items.some((item) => isCommitmentItem(item));
  const other = items.some(
    (item) => !isCommitmentItem(item) && !isQuietRelationship(item),
  );
  if (quietUndated && !commitment && !other) {
    return "Sorted by days since contact.";
  }
  if (commitment && quietUndated && !other) {
    return "Commitments first. Undated quiet relationships by days since contact.";
  }
  if (quietUndated) {
    return commitment
      ? "Commitments first, then by importance and due date. Undated quiet relationships by days since contact."
      : "Sorted by importance, then due date. Undated quiet relationships by days since contact.";
  }
  if (items.some((item) => item.dueDate)) {
    return "Sorted by importance, then due date.";
  }
  return "Sorted by importance.";
}

/** The person and the company, in the same words the row, the form, and Set aside use. */
export function attentionWho(item: {
  objectType: string;
  sourceObjectName: string;
  companyName?: string;
}): { person: string | null; company: string | null; label: string } {
  const company = item.companyName?.trim() || null;
  const person =
    item.objectType === "Contact" ? item.sourceObjectName.trim() || null : null;
  if (person && company && person.toLowerCase() !== company.toLowerCase()) {
    return { person, company, label: `${person}, ${company}` };
  }
  if (person) return { person, company, label: person };
  const name = company || item.sourceObjectName.trim();
  return { person: null, company: name || null, label: name };
}

/** Visible verb. The first word stays capitalized. The rest are sentence case. */
export function sentenceCaseAction(label: string): string {
  const words = label.trim().split(/\s+/);
  return words
    .map((word, index) =>
      index === 0
        ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
        : word.toLowerCase(),
    )
    .join(" ");
}

/**
 * Why this matters — written for the specific situation, not the severity bucket.
 * Reality First: no invented figures, only what the rule actually observed.
 */
export function attentionImpact(
  item: Pick<AttentionItem, "ruleId" | "companyName" | "sourceObjectName" | "severity">,
): string {
  const name = item.companyName?.trim() || item.sourceObjectName;
  switch (item.ruleId) {
    case "stalled_opportunity":
      return `${name} has gone quiet — the longer it stays that way, the harder the deal is to revive.`;
    case "no_recent_contact":
    case "maintain_momentum":
      return `The relationship with ${name} is cooling — it is easier to keep warm than to restart.`;
    case "no_activity":
    case "make_first_contact":
      return `Nothing is recorded with ${name} yet — we cannot qualify or plan until a first conversation happens.`;
    case "missing_stakeholders":
    case "add_primary_contact":
      return `The deal with ${name} rests on too few people — if one steps back, we lose access.`;
    case "overdue_followup":
    case "due_today":
      return `A commitment to ${name} is open — keeping it protects our credibility.`;
    case "incomplete_document_set":
    case "package_not_transmitted":
      return `${name} cannot move forward until the documents are complete and sent.`;
    case "classify_relationship":
      return `Until we know what ${name} is to us, SmartAssist cannot recommend the right next step.`;
    case "supplier_follow_through":
      return `An open commitment with supplier ${name} may hold up delivery if nobody follows through.`;
    case "create_new_opportunity":
      return `${name} has no tracked opportunity — any revenue here is not being managed.`;
    case "risk_threshold_exceeded":
      return `Risk on ${name} has passed the level where it needs your decision.`;
    default:
      return item.severity === "urgent"
        ? `${name} needs a decision now — waiting costs momentum.`
        : `${name} needs attention — it will slow progress if left.`;
  }
}

/** Home budget: how many deduplicated rows show before "Show all". */
export const TODAY_ATTENTION_VISIBLE = 5;
/** Home budget: Active Assist proposals shown at once. */
export const TODAY_PROPOSALS_VISIBLE = 3;

/** One proposal per company, in the order given (already ranked by severity). */
export function dedupeByCompany<T extends { companyId?: string; id: string }>(
  proposals: T[],
): T[] {
  const seen = new Set<string>();
  return proposals.filter((proposal) => {
    const key = proposal.companyId ?? proposal.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfDayMs(value: Date): number {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
}

/**
 * Tasks the user owns that fall due after today but within a week. Today already shows
 * overdue / due-today commitments as Attention rows; this is the quiet "what is coming"
 * count — never a second list. Items already surfaced as rows are excluded.
 */
export function countUpcomingTasks(
  activities: Activity[],
  ownerName: string | undefined,
  surfacedActivityIds: ReadonlySet<string>,
  now: Date = new Date(),
): number {
  const owner = ownerName?.trim().toLowerCase();
  if (!owner) return 0;
  const today = startOfDayMs(now);
  return activities.filter((activity) => {
    if (activity.ActivityType !== "Task" || !isFollowUpOpen(activity)) return false;
    if (activity.ActivityOwner?.Title?.trim().toLowerCase() !== owner) return false;
    if (!activity.NextActionDate) return false;
    if (surfacedActivityIds.has(activity.ActivityID)) return false;
    const due = startOfDayMs(new Date(activity.NextActionDate));
    return due > today && due <= today + 7 * DAY_MS;
  }).length;
}