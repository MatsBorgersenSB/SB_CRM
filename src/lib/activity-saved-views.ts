import {
  DEFAULT_ACTIVITY_QUERY,
  OWNER_SPECIAL,
  type ActivityQueryState,
} from "@/lib/activity-query";

export const ACTIVITY_SAVED_VIEWS_STORAGE_KEY = "smartcrm-activity-saved-views";

export type ActivitySavedView = {
  id: string;
  name: string;
  builtIn?: boolean;
  query: Partial<ActivityQueryState>;
};

export const BUILT_IN_ACTIVITY_VIEWS: ActivitySavedView[] = [
  {
    id: "builtin-overdue",
    name: "Overdue follow-ups",
    builtIn: true,
    query: {
      scope: "all_open",
      datePreset: "overdue",
      sort: { key: "dueDate", dir: "asc" },
    },
  },
  {
    id: "builtin-my-tasks",
    name: "My open tasks",
    builtIn: true,
    query: {
      scope: "my_work",
      types: ["Task"],
      sort: { key: "dueDate", dir: "asc" },
    },
  },
  {
    id: "builtin-shared",
    name: "Shared with me",
    builtIn: true,
    query: {
      scope: "all_open",
      owners: [OWNER_SPECIAL.SHARED_WITH_ME],
      sort: { key: "dueDate", dir: "asc" },
    },
  },
  {
    id: "builtin-meetings-30d",
    name: "Meetings (last 30 days)",
    builtIn: true,
    query: {
      scope: "all",
      types: ["Meeting", "Teams Meeting", "Site Visit"],
      datePreset: "last_30d",
      sort: { key: "activityDate", dir: "desc" },
    },
  },
  {
    id: "builtin-events",
    name: "Tradeshows & seminars",
    builtIn: true,
    query: {
      scope: "all",
      types: ["Tradeshow", "Seminar"],
      sort: { key: "activityDate", dir: "desc" },
    },
  },
  {
    id: "builtin-risks",
    name: "Activities with risks",
    builtIn: true,
    query: {
      scope: "all_open",
      flags: ["has_risks"],
      sort: { key: "attention", dir: "desc" },
    },
  },
];

export function readCustomActivityViews(): ActivitySavedView[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(ACTIVITY_SAVED_VIEWS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is ActivitySavedView =>
        Boolean(entry && typeof entry.id === "string" && typeof entry.name === "string" && entry.query),
    );
  } catch {
    return [];
  }
}

export function writeCustomActivityViews(views: ActivitySavedView[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      ACTIVITY_SAVED_VIEWS_STORAGE_KEY,
      JSON.stringify(views.filter((v) => !v.builtIn)),
    );
  } catch {
    /* ignore */
  }
}

export function materializeSavedView(view: ActivitySavedView): ActivityQueryState {
  return {
    ...DEFAULT_ACTIVITY_QUERY,
    ...view.query,
  };
}
