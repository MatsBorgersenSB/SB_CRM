/**
 * Smart Attention Engine — canonical attention item (Phase 5A).
 * Users should not search for work; SmartCRM surfaces it.
 */

export type AttentionSeverity =
  | "urgent"
  | "needs_attention"
  | "waiting"
  | "healthy"
  | "completed";

export type AttentionStatus = "open" | "completed" | "dismissed";

export type AttentionObjectType =
  | "Company"
  | "Contact"
  | "Opportunity"
  | "Activity"
  | "Document"
  | "DocumentSet"
  | "TransmissionPackage"
  | "CommercialBaseline"
  | "Tender";

export type AttentionItem = {
  id: string;
  /** Primary entity this attention item refers to. */
  sourceObjectId: string;
  sourceObjectName: string;
  objectType: AttentionObjectType;
  severity: AttentionSeverity;
  status: AttentionStatus;
  /** Why this needs attention — shown as impact context. */
  recommendation: string;
  /** Primary suggested action label. */
  suggestedAiAction: string;
  ownerId?: string;
  ownerLabel?: string;
  dueDate?: string;
  /** Object 360 — company, deal, activity. */
  href: string;
  /**
   * The listed issue (mail, activity, deal). When omitted, `href` is the issue.
   * May be an Outlook URL.
   */
  issueHref?: string;
  companyId?: string;
  companyName?: string;
  /** Internal rule id — not shown in primary UI. */
  ruleId: string;
  /** Optional contact context for compose/call actions. */
  contactEmail?: string;
  contactPhone?: string;
  /** Days since the last real contact. Set on quiet relationships so Today can order them. */
  daysSinceContact?: number;
  /** Mail SmartCRM already stored for this commitment. Readable even when Outlook belongs to someone else. */
  storedMail?: AttentionStoredMail;
};

/** Synced EmailMessageRecord evidence for a commitment. */
export type AttentionStoredMail = {
  id: string;
  subject: string;
  senderEmail: string;
  recipientEmails: string[];
  sentAt: string;
  bodyPreview: string | null;
  mailboxEmail: string | null;
};

export type AttentionActionKind =
  | "draft_email"
  | "schedule_meeting"
  | "create_contact"
  | "create_activity"
  | "build_document_set"
  | "create_transmission_package"
  | "navigate"
  | "complete_commitment";

export type AttentionAction = {
  kind: AttentionActionKind;
  label: string;
  href?: string;
  email?: string;
  phone?: string;
};

export type AttentionQueue = {
  urgent: AttentionItem[];
  needs_attention: AttentionItem[];
  waiting: AttentionItem[];
  healthy: AttentionItem[];
  completed: AttentionItem[];
};

export const ATTENTION_SEVERITY_LABELS: Record<AttentionSeverity, string> = {
  urgent: "Urgent",
  needs_attention: "Needs attention",
  waiting: "Waiting",
  healthy: "Healthy",
  completed: "Completed",
};

import {
  ATTENTION_SEVERITY_ICONS,
  ATTENTION_OBJECT_ICONS,
} from "@/lib/smartcrm-visual-language";

export { ATTENTION_SEVERITY_ICONS, ATTENTION_OBJECT_ICONS };

export const ATTENTION_SEVERITY_STYLES: Record<AttentionSeverity, string> = {
  urgent:
    "border-red-500/25 bg-red-500/5 text-red-700 dark:border-red-400/30 dark:bg-red-400/10 dark:text-red-300",
  needs_attention: "border-upcycle-orange/25 bg-upcycle-orange/5 text-upcycle-orange",
  waiting: "border-carbon-blue/15 bg-carbon-blue/[0.03] text-carbon-blue/75",
  healthy:
    "border-emerald-500/20 bg-emerald-500/5 text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/10 dark:text-emerald-300",
  completed: "border-carbon-blue/10 bg-carbon-blue/[0.02] text-carbon-blue/70",
};

export const SEVERITY_RANK: Record<AttentionSeverity, number> = {
  urgent: 0,
  needs_attention: 1,
  waiting: 2,
  healthy: 3,
  completed: 4,
};

export function groupAttentionBySeverity(items: AttentionItem[]): AttentionQueue {
  const queue: AttentionQueue = {
    urgent: [],
    needs_attention: [],
    waiting: [],
    healthy: [],
    completed: [],
  };

  for (const item of items) {
    if (item.status === "completed") {
      queue.completed.push(item);
    } else {
      queue[item.severity].push(item);
    }
  }

  return queue;
}

/** Click target for the Attention Item / recommended action. */
export function attentionIssueHref(item: Pick<AttentionItem, "href" | "issueHref">): string {
  return item.issueHref?.trim() || item.href;
}

export function isExternalAttentionHref(href: string): boolean {
  return (
    href.startsWith("https://") ||
    href.startsWith("http://") ||
    href.startsWith("mailto:") ||
    href.startsWith("tel:")
  );
}

function attentionLane(item: AttentionItem): number {
  if (item.ruleId === "overdue_followup" || item.ruleId === "due_today") return 0;
  if (
    item.ruleId === "no_recent_contact" ||
    item.ruleId === "maintain_momentum" ||
    (item.ruleId === "schedule_follow_up_call" &&
      /cooling|days ago|days since/i.test(item.recommendation))
  ) {
    return 2;
  }
  return 1;
}

function isQuietRule(ruleId: string): boolean {
  return ruleId === "no_recent_contact" || ruleId === "maintain_momentum";
}

function quietDays(item: AttentionItem): number {
  if (typeof item.daysSinceContact === "number" && Number.isFinite(item.daysSinceContact)) {
    return item.daysSinceContact;
  }
  const match = /(\d+)\s+days/.exec(item.recommendation);
  return match ? Number(match[1]) : 0;
}

function byDueDate(a: AttentionItem, b: AttentionItem): number {
  if (a.dueDate && b.dueDate) {
    return new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime();
  }
  if (a.dueDate) return -1;
  if (b.dueDate) return 1;
  return 0;
}

export function sortAttentionItems(items: AttentionItem[]): AttentionItem[] {
  return [...items].sort((a, b) => {
    const laneDiff = attentionLane(a) - attentionLane(b);
    if (laneDiff !== 0) return laneDiff;
    const severityDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (severityDiff !== 0) return severityDiff;
    const dueDiff = byDueDate(a, b);
    if (dueDiff !== 0) return dueDiff;
    if (isQuietRule(a.ruleId) && isQuietRule(b.ruleId)) {
      const daysDiff = quietDays(b) - quietDays(a);
      if (daysDiff !== 0) return daysDiff;
    }
    // Node defaults to nb-NO and the browser to en-US. A bare localeCompare
    // puts Å/Ø names in different places on each side and the row icons fail hydration.
    const nameDiff = a.sourceObjectName.localeCompare(b.sourceObjectName, "nb");
    if (nameDiff !== 0) return nameDiff;
    if (a.id === b.id) return 0;
    return a.id < b.id ? -1 : 1;
  });
}

/** Flatten severity buckets into one sorted list for table views */
export function flattenAttentionQueue(
  queue: AttentionQueue,
  options?: { includeHealthy?: boolean; limit?: number },
): AttentionItem[] {
  const items = sortAttentionItems([
    ...queue.urgent,
    ...queue.needs_attention,
    ...queue.waiting,
    ...(options?.includeHealthy !== false ? queue.healthy : []),
  ]);
  return options?.limit ? items.slice(0, options.limit) : items;
}
