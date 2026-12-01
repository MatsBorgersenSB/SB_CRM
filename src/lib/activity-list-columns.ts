/**
 * Activities list column visibility — core review & decision columns stay fixed;
 * optional columns are user-toggled and persisted per browser.
 */

export const ACTIVITY_LIST_COLUMNS_STORAGE_KEY = "smartcrm-activities-list-columns";

export const ACTIVITY_LIST_OPTIONAL_COLUMNS = [
  { id: "activityId", label: "Activity ID", defaultVisible: false },
  { id: "contact", label: "Contact", defaultVisible: false },
  { id: "priority", label: "Priority", defaultVisible: false },
  { id: "outcome", label: "Outcome", defaultVisible: false },
  { id: "summary", label: "Summary / Notes", defaultVisible: false },
  { id: "signals", label: "Risks & Docs", defaultVisible: false },
] as const;

export type ActivityListOptionalColumnId =
  (typeof ACTIVITY_LIST_OPTIONAL_COLUMNS)[number]["id"];

export type ActivityListColumnVisibility = Record<ActivityListOptionalColumnId, boolean>;

export function defaultActivityListColumnVisibility(): ActivityListColumnVisibility {
  return Object.fromEntries(
    ACTIVITY_LIST_OPTIONAL_COLUMNS.map((column) => [column.id, column.defaultVisible]),
  ) as ActivityListColumnVisibility;
}

export function readActivityListColumnVisibility(): ActivityListColumnVisibility {
  const defaults = defaultActivityListColumnVisibility();
  if (typeof window === "undefined") return defaults;

  try {
    const raw = window.localStorage.getItem(ACTIVITY_LIST_COLUMNS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Record<string, unknown>>;
    const next = { ...defaults };
    for (const column of ACTIVITY_LIST_OPTIONAL_COLUMNS) {
      const value = parsed[column.id];
      if (typeof value === "boolean") next[column.id] = value;
    }
    return next;
  } catch {
    return defaults;
  }
}

export function writeActivityListColumnVisibility(
  visibility: ActivityListColumnVisibility,
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      ACTIVITY_LIST_COLUMNS_STORAGE_KEY,
      JSON.stringify(visibility),
    );
  } catch {
    /* ignore quota/storage errors */
  }
}

export function countVisibleActivityOptionalColumns(
  visibility: ActivityListColumnVisibility,
): number {
  return ACTIVITY_LIST_OPTIONAL_COLUMNS.filter((column) => visibility[column.id]).length;
}
