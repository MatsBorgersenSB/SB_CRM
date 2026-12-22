import {
  attentionWho,
  isCommitmentItem,
  isQuietRelationship,
} from "@/lib/attention-focus";
import type { AttentionItem } from "@/types/attention-item";
import { normalizeMultiFilter } from "@/types/workspace-filters";

export const ATTENTION_OWNER_ALL = "all";
export const ATTENTION_OWNER_MINE = "Mine";
export const ATTENTION_OWNER_UNASSIGNED = "Unassigned";

export type AttentionKind = "promise" | "mail" | "quiet" | "other";
export type AttentionDueFilter = "all" | "overdue" | "today" | "dated" | "undated";

export type AttentionQueueFilters = {
  owner?: string;
  kinds?: string[];
  due?: string;
  search?: string;
  currentUserName?: string;
  today?: string;
};

const MAIL_RULES = new Set(["recent_inbound_mail", "mail_filing_gap"]);

export function attentionKind(
  item: Pick<AttentionItem, "ruleId" | "recommendation">,
): AttentionKind {
  if (isCommitmentItem(item)) return "promise";
  if (MAIL_RULES.has(item.ruleId)) return "mail";
  if (isQuietRelationship(item)) return "quiet";
  return "other";
}

export function localIsoDay(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function dueDay(item: Pick<AttentionItem, "dueDate">): string | null {
  const raw = item.dueDate?.trim();
  if (!raw) return null;
  return raw.slice(0, 10);
}

function matchesOwner(
  item: AttentionItem,
  owner: string,
  currentUserName?: string,
): boolean {
  if (!owner || owner === ATTENTION_OWNER_ALL) return true;
  const label = item.ownerLabel?.trim() ?? "";
  if (owner.toLowerCase() === ATTENTION_OWNER_UNASSIGNED.toLowerCase()) {
    return label.length === 0;
  }
  if (owner.toLowerCase() === ATTENTION_OWNER_MINE.toLowerCase()) {
    const mine = currentUserName?.trim().toLowerCase() ?? "";
    return mine.length > 0 && label.toLowerCase() === mine;
  }
  return label.toLowerCase() === owner.trim().toLowerCase();
}

function matchesDue(item: AttentionItem, due: string, today: string): boolean {
  if (!due || due === "all") return true;
  const day = dueDay(item);
  if (due === "undated") return day == null;
  if (due === "dated") return day != null;
  if (!day) return false;
  if (due === "today") return day === today;
  if (due === "overdue") return day < today;
  return true;
}

function matchesSearch(item: AttentionItem, search: string): boolean {
  const query = search.trim().toLowerCase();
  if (!query) return true;
  const who = attentionWho(item);
  const haystack = [
    who.label,
    who.person,
    who.company,
    item.sourceObjectName,
    item.companyName,
    item.recommendation,
    item.suggestedAiAction,
    item.ownerLabel,
    item.storedMail?.subject,
    item.storedMail?.bodyPreview,
    item.storedMail?.senderEmail,
  ]
    .filter((value): value is string => Boolean(value?.trim()))
    .join(" ")
    .toLowerCase();
  return haystack.includes(query);
}

/** AND across owner, kind, due, and search. Kind values OR within that filter. */
export function filterAttentionItems(
  items: AttentionItem[],
  filters: AttentionQueueFilters,
): AttentionItem[] {
  const kinds = normalizeMultiFilter(filters.kinds);
  const today = filters.today ?? localIsoDay();
  return items.filter((item) => {
    if (!matchesOwner(item, filters.owner ?? ATTENTION_OWNER_ALL, filters.currentUserName)) {
      return false;
    }
    if (kinds.length > 0 && !kinds.includes(attentionKind(item))) return false;
    if (!matchesDue(item, filters.due ?? "all", today)) return false;
    if (!matchesSearch(item, filters.search ?? "")) return false;
    return true;
  });
}

export type TodayFilterState = {
  owner: string;
  kinds: string[];
  due: string;
  search: string;
};

export function parseTodayFilters(params: {
  owner?: string | null;
  kind?: string | null;
  due?: string | null;
  q?: string | null;
}): TodayFilterState {
  const ownerRaw = params.owner?.trim() ?? "";
  const owner = !ownerRaw
    ? ATTENTION_OWNER_MINE
    : ownerRaw.toLowerCase() === "all"
      ? ATTENTION_OWNER_ALL
      : ownerRaw;
  const kinds = (params.kind ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const due = params.due?.trim() || "all";
  return {
    owner,
    kinds,
    due,
    search: params.q?.trim() ?? "",
  };
}

export function buildTodayFilterHref(filters: TodayFilterState): string {
  const params = new URLSearchParams();
  if (filters.owner === ATTENTION_OWNER_ALL) params.set("owner", "all");
  else if (filters.owner && filters.owner !== ATTENTION_OWNER_MINE) {
    params.set("owner", filters.owner);
  }
  if (filters.kinds.length > 0) params.set("kind", filters.kinds.join(","));
  if (filters.due && filters.due !== "all") params.set("due", filters.due);
  if (filters.search.trim()) params.set("q", filters.search.trim());
  const qs = params.toString();
  return qs ? `/?${qs}` : "/";
}

export function attentionOwnerOptions(
  items: AttentionItem[],
  currentUserName?: string,
): Array<{ value: string; label: string }> {
  const names = [
    ...new Set(
      items
        .map((item) => item.ownerLabel?.trim())
        .filter((label): label is string => typeof label === "string" && label.length > 0 && !/^role:/i.test(label)),
    ),
  ].sort((a, b) => a.localeCompare(b));
  const options = [
    { value: ATTENTION_OWNER_MINE, label: "Mine" },
    ...names
      .filter((name) => name.toLowerCase() !== currentUserName?.trim().toLowerCase())
      .map((name) => ({ value: name, label: name })),
  ];
  if (items.some((item) => !item.ownerLabel?.trim())) {
    options.push({ value: ATTENTION_OWNER_UNASSIGNED, label: "Unassigned" });
  }
  return options;
}
