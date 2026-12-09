"use client";

import { useSyncExternalStore } from "react";

export type RecentVisitKind = "company" | "contact" | "opportunity" | "project";

export type RecentWorkspaceVisit = {
  kind: RecentVisitKind;
  id: string;
  label: string;
  subtitle?: string;
  href: string;
  secondaryHref?: string;
  secondaryLabel?: string;
  visitedAt: number;
};

const STORAGE_KEY = "smartcrm.recent-workspace-visits.v1";
const CHANGE_EVENT = "smartcrm:recent-workspace-visits";
const MAX_PER_KIND = 4;

const EMPTY_LIST: RecentWorkspaceVisit[] = [];

let cachedRaw: string | null | undefined;
let cachedParsed: Record<RecentVisitKind, RecentWorkspaceVisit[]> = {
  company: EMPTY_LIST,
  contact: EMPTY_LIST,
  opportunity: EMPTY_LIST,
  project: EMPTY_LIST,
};

function emptyBuckets(): Record<RecentVisitKind, RecentWorkspaceVisit[]> {
  return {
    company: [],
    contact: [],
    opportunity: [],
    project: [],
  };
}

function readBuckets(): Record<RecentVisitKind, RecentWorkspaceVisit[]> {
  if (typeof window === "undefined") return cachedParsed;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === cachedRaw) return cachedParsed;
    cachedRaw = raw;
    if (!raw) {
      cachedParsed = {
        company: EMPTY_LIST,
        contact: EMPTY_LIST,
        opportunity: EMPTY_LIST,
        project: EMPTY_LIST,
      };
      return cachedParsed;
    }
    const parsed = JSON.parse(raw) as Partial<
      Record<RecentVisitKind, RecentWorkspaceVisit[]>
    >;
    cachedParsed = {
      company: Array.isArray(parsed.company) ? parsed.company : EMPTY_LIST,
      contact: Array.isArray(parsed.contact) ? parsed.contact : EMPTY_LIST,
      opportunity: Array.isArray(parsed.opportunity) ? parsed.opportunity : EMPTY_LIST,
      project: Array.isArray(parsed.project) ? parsed.project : EMPTY_LIST,
    };
    return cachedParsed;
  } catch {
    return cachedParsed;
  }
}

export function recordWorkspaceVisit(
  visit: Omit<RecentWorkspaceVisit, "visitedAt">,
): void {
  if (typeof window === "undefined") return;
  const label = visit.label.trim();
  if (!visit.id || !label || !visit.href) return;

  try {
    const current = readBuckets();
    const next = emptyBuckets();
    for (const kind of ["company", "contact", "opportunity", "project"] as const) {
      next[kind] = [...current[kind]];
    }

    const filtered = next[visit.kind].filter((item) => item.id !== visit.id);
    next[visit.kind] = [
      { ...visit, label, visitedAt: Date.now() },
      ...filtered,
    ].slice(0, MAX_PER_KIND);

    const serialized = JSON.stringify(next);
    window.localStorage.setItem(STORAGE_KEY, serialized);
    cachedRaw = serialized;
    cachedParsed = next;
    window.dispatchEvent(new Event(CHANGE_EVENT));
  } catch {
    // Ignore storage quota / private-mode restrictions.
  }
}

function subscribe(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === STORAGE_KEY) callback();
  };
  window.addEventListener(CHANGE_EVENT, callback);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, callback);
    window.removeEventListener("storage", onStorage);
  };
}

export function useRecentWorkspaceVisits(
  kind: RecentVisitKind | undefined,
  limit = 3,
): RecentWorkspaceVisit[] {
  const bucket = useSyncExternalStore(
    subscribe,
    () => (kind ? readBuckets()[kind] : EMPTY_LIST),
    () => EMPTY_LIST,
  );
  if (!kind || bucket.length === 0) return EMPTY_LIST;
  return bucket.slice(0, limit);
}
