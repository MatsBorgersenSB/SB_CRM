"use client";

import { formatDate, formatShortDate, formatTime } from "@/lib/regional-format-preference";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowUpRight, ChevronLeft, ChevronRight, Download, Plus, RefreshCw, Search, Video, X } from "lucide-react";
import { ActivityCreateWizard } from "@/components/activities/activity-create-wizard";
import { COMPANY_SECTOR_PRESETS } from "@/lib/company-sectors";
import { FilterTransparencyBar } from "@/components/ui/filter-transparency-bar";
import { SmartAssistResolutionCard } from "@/components/smartassist/SmartAssistResolutionCard";
import { useAuth } from "@/context/auth-context";
import type { UntrackedOutlookCalendarEvent } from "@/app/api/m365/calendar/upcoming/route";
import type { SmartAssistResolution } from "@/lib/smartassist/omniOrchestrator";
import { cn } from "@/lib/cn";
import type { Company } from "@/types/company";
import type { PipelineRow } from "@/types/pipeline";
import type { StandardBioUserRecord } from "@/types/user-access";
import type { FilterSummaryChip } from "@/types/workspace-filters";
import {
  FLOATING_ACTIVITIES,
  SMART_ACTIVITY_TYPES,
  TIME_BOUND_ACTIVITIES,
  isAllDayActivityType,
  smartActivityLabel,
  toSmartActivityType,
  type SmartActivityType,
} from "@/types/activity";
import {
  CALENDAR_QUERY,
  activityDateKey,
  addDays,
  coversDay,
  dateKey,
  daysInRange,
  endOfDay,
  formatDealAmount,
  sectorBorderClass,
  startOfDay,
  startOfWeek,
  visibleRange,
  type CalendarActivity,
  type CalendarSectorFilter,
  type CalendarView,
} from "@/types/calendar-activity";

const HOUR_START = 7;
const HOUR_END = 19;
const HOURS = Array.from({ length: HOUR_END - HOUR_START }, (_, index) => HOUR_START + index);
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function isBannerCalendarActivity(activity: CalendarActivity): boolean {
  if (isAllDayActivityType(activity.type)) return true;
  const startKey = activityDateKey(activity.startDate);
  const endKey = activityDateKey(activity.endDate);
  return Boolean(startKey && endKey && endKey > startKey);
}

const inputClass =
  "mt-1 w-full border border-border bg-white px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-primary/40";

export function ActivityCalendar({
  companies = [],
  pipelines = [],
  assignableUsers = [],
}: {
  companies?: Company[];
  pipelines?: PipelineRow[];
  assignableUsers?: StandardBioUserRecord[];
} = {}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { user } = useAuth();

  const [view, setView] = useState<CalendarView>("work_week");
  const [anchor, setAnchor] = useState(() => new Date());
  const [sector, setSector] = useState<CalendarSectorFilter>("all");
  const [type, setType] = useState<SmartActivityType | "all">(() => {
    const first = searchParams.get("type")?.split(",")[0]?.trim();
    const mapped = toSmartActivityType(first);
    return mapped || "all";
  });
  const [companyFilter, setCompanyFilter] = useState<string>(
    () => searchParams.get("company") ?? "",
  );
  const [search, setSearch] = useState<string>(() => searchParams.get("q") ?? "");
  const [showCompleted, setShowCompleted] = useState<boolean>(
    () => searchParams.get("scope") === "all" || searchParams.get("scope") === "completed",
  );
  const [activities, setActivities] = useState<CalendarActivity[]>([]);
  const [outlookEvents, setOutlookEvents] = useState<CalendarActivity[]>([]);
  const [outlookNotice, setOutlookNotice] = useState<{
    message: string;
    canReconnect: boolean;
  } | null>(null);
  const [saveOutlookError, setSaveOutlookError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);
  const [savingOutlookId, setSavingOutlookId] = useState<string | null>(null);
  const [loadedRangeKey, setLoadedRangeKey] = useState<string>("");
  const [errorRangeKey, setErrorRangeKey] = useState<string>("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pendingIds, setPendingIds] = useState<string[]>([]);

  const syncCalendarParams = useCallback(
    (patch: { type?: SmartActivityType | "all"; company?: string; q?: string }) => {
      const next = new URLSearchParams(
        typeof window !== "undefined" ? window.location.search : searchParams.toString(),
      );
      if (patch.type !== undefined) {
        if (patch.type === "all") next.delete("type");
        else next.set("type", smartActivityLabel(patch.type));
      }
      if (patch.company !== undefined) {
        if (!patch.company) next.delete("company");
        else next.set("company", patch.company);
      }
      if (patch.q !== undefined) {
        if (!patch.q.trim()) next.delete("q");
        else next.set("q", patch.q.trim());
      }
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  const range = useMemo(() => visibleRange(view, anchor), [view, anchor]);
  const rangeKey = `${range.start.toISOString()}|${range.end.toISOString()}|${reloadTick}`;
  const status: "loading" | "ready" | "error" =
    errorRangeKey === rangeKey
      ? "error"
      : loadedRangeKey === rangeKey
        ? "ready"
        : "loading";

  useEffect(() => {
    const controller = new AbortController();
    const onFocus = () => {
      /* Refetch is intentionally disabled. */
    };
    if (CALENDAR_QUERY.revalidateOnFocus) {
      window.addEventListener("focus", onFocus);
    }
    const params = new URLSearchParams({
      startDate: range.start.toISOString(),
      endDate: range.end.toISOString(),
    });
    fetch(`/api/calendar/activities?${params}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Calendar request failed");
        return response.json() as Promise<{ activities: CalendarActivity[] }>;
      })
      .then((body) => {
        setActivities(body.activities);
        setLoadedRangeKey(rangeKey);
        setErrorRangeKey("");
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setErrorRangeKey(rangeKey);
      });

    fetch(`/api/m365/calendar/upcoming?${params}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: {
        events?: UntrackedOutlookCalendarEvent[];
        connected?: boolean;
        errorCode?: string;
      } | null) => {
        const outlookEvents = Array.isArray(payload?.events) ? payload.events : null;
        if (!payload || outlookEvents === null || payload.connected === false) {
          setOutlookEvents([]);
          setOutlookNotice(
            payload?.connected === false
              ? payload.errorCode === "ENCRYPTION_SECRET_MISSING"
                ? {
                    message:
                      "Outlook and Teams are not synced. This server is missing TOKEN_ENCRYPTION_SECRET, so it cannot read the Microsoft connection. Add the same secret as production and restart. Do not reconnect Microsoft until that secret is in place.",
                    canReconnect: false,
                  }
                : payload.errorCode === "DECRYPT_FAILED"
                  ? {
                      message:
                        "Outlook and Teams are not synced. The saved Microsoft connection was encrypted with a different secret. Reconnect Microsoft 365 to sync your calendar.",
                      canReconnect: true,
                    }
                  : {
                      message:
                        "Outlook and Teams are not synced. Connect Microsoft 365 to show and link your Outlook and Teams meetings.",
                      canReconnect: true,
                    }
              : {
                  message: "Outlook meetings could not be loaded.",
                  canReconnect: false,
                },
          );
          return;
        }
        setOutlookNotice(null);
        setOutlookEvents(
          outlookEvents.map((ev) => ({
            id: `outlook:${ev.id}`,
            title: ev.subject,
            type: ev.isTeams ? "TEAMS_MEETING" : "MEETING",
            startDate: ev.startDate,
            endDate: ev.endDate,
            isAiProposed: false,
            completedAt: null,
            teamsJoinUrl: ev.joinUrl,
            outlookOnly: true,
            outlookEventId: ev.id,
            outlookWebLink: ev.webLink,
            outlookAttendees: ev.attendees,
            event: ev.location
              ? { location: ev.location, website: null, organizer: null, objective: null, themes: [] }
              : null,
            companyId: ev.suggestedCompanyId,
            opportunityId: null,
            company: ev.suggestedCompanyId && ev.suggestedCompanyName
              ? { id: ev.suggestedCompanyId, name: ev.suggestedCompanyName, sectorTag: null }
              : null,
            opportunity: null,
          })),
        );
      })
      .catch(() => {
        setOutlookEvents([]);
        setOutlookNotice({
          message: "Outlook meetings could not be loaded.",
          canReconnect: false,
        });
      });

    return () => {
      controller.abort();
      window.removeEventListener("focus", onFocus);
    };
  }, [rangeKey, range.start, range.end]);

  const combinedActivities = useMemo(
    () => [...activities, ...outlookEvents],
    [activities, outlookEvents],
  );

  const companyOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const company of companies) {
      map.set(company.CompanyID, company.Title);
    }
    for (const act of activities) {
      if (act.company) {
        const matched = companies.find(
          (c) => c.Title.toLowerCase() === act.company!.name.toLowerCase(),
        );
        if (!matched) map.set(act.company.id, act.company.name);
      }
    }
    return Array.from(map.entries())
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label, "en"));
  }, [activities, companies]);

  const matchesFilters = useCallback(
    (activity: CalendarActivity) => {
      if (!showCompleted && activity.completedAt) return false;
      if (type !== "all" && activity.type !== type) return false;
      if (sector !== "all" && activity.company?.sectorTag !== sector) return false;
      if (companyFilter) {
        const selectedCompany = companies.find(
          (c) => c.CompanyID === companyFilter || c.Title === companyFilter,
        );
        const matchesId = activity.company?.id === companyFilter;
        const matchesName =
          selectedCompany &&
          activity.company?.name.toLowerCase() === selectedCompany.Title.toLowerCase();
        const matchesRaw =
          activity.company?.name.toLowerCase() === companyFilter.toLowerCase();
        if (!matchesId && !matchesName && !matchesRaw) return false;
      }
      const trimmed = search.trim().toLowerCase();
      if (trimmed) {
        const tokens = trimmed.split(/\s+/).filter(Boolean);
        const haystack = [
          activity.title,
          smartActivityLabel(activity.type),
          activity.company?.name,
          activity.opportunity?.title,
          activity.event?.location,
          activity.event?.organizer,
          ...(activity.event?.themes ?? []),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!tokens.every((token) => haystack.includes(token))) return false;
      }
      return true;
    },
    [sector, type, companyFilter, companies, search, showCompleted],
  );

  const visibleCount = useMemo(
    () => combinedActivities.filter(matchesFilters).length,
    [combinedActivities, matchesFilters],
  );

  const activeFilterChips = useMemo<FilterSummaryChip[]>(() => {
    const chips: FilterSummaryChip[] = [];
    if (!showCompleted) {
      chips.push({
        id: "status",
        label: "Status",
        value: "Open only",
        onRemove: () => setShowCompleted(true),
      });
    }
    if (type !== "all") {
      chips.push({
        id: "type",
        label: "Type",
        value: smartActivityLabel(type),
        onRemove: () => {
          setType("all");
          syncCalendarParams({ type: "all" });
        },
      });
    }
    if (companyFilter) {
      const label =
        companyOptions.find((c) => c.value === companyFilter)?.label ?? companyFilter;
      chips.push({
        id: "company",
        label: "Company",
        value: label,
        onRemove: () => {
          setCompanyFilter("");
          syncCalendarParams({ company: "" });
        },
      });
    }
    if (sector !== "all") {
      chips.push({
        id: "sector",
        label: "Sector",
        value: sector,
        onRemove: () => setSector("all"),
      });
    }
    if (search.trim()) {
      chips.push({
        id: "search",
        label: "Search",
        value: search.trim(),
        onRemove: () => {
          setSearch("");
          syncCalendarParams({ q: "" });
        },
      });
    }
    return chips;
  }, [showCompleted, type, companyFilter, companyOptions, sector, search, syncCalendarParams]);

  const handleClearAllCalendarFilters = useCallback(() => {
    setShowCompleted(true);
    setType("all");
    setCompanyFilter("");
    setSector("all");
    setSearch("");
    syncCalendarParams({ type: "all", company: "", q: "" });
  }, [syncCalendarParams]);

  const floatingWindow = useMemo(() => {
    if (view === "week" || view === "work_week") return visibleRange(view, anchor);
    return { start: startOfDay(anchor), end: endOfDay(anchor) };
  }, [view, anchor]);

  const floating = useMemo(
    () =>
      activities.filter((activity) => {
        if (!(FLOATING_ACTIVITIES as readonly string[]).includes(activity.type)) return false;
        if (!matchesFilters(activity)) return false;
        const key = activityDateKey(activity.startDate);
        if (!key) return false;
        return key >= dateKey(floatingWindow.start) && key <= dateKey(floatingWindow.end);
      }),
    [activities, floatingWindow, matchesFilters],
  );

  const timed = useMemo(
    () =>
      combinedActivities.filter(
        (activity) =>
          (TIME_BOUND_ACTIVITIES as readonly string[]).includes(activity.type) &&
          matchesFilters(activity),
      ),
    [combinedActivities, matchesFilters],
  );

  const selected = combinedActivities.find((activity) => activity.id === selectedId) ?? null;

  const saveOutlookEvent = useCallback(async (activity: CalendarActivity) => {
    if (!activity.outlookEventId) return;
    setSavingOutlookId(activity.outlookEventId);
    setSaveOutlookError(null);
    try {
      const res = await fetch("/api/calendar/links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventId: activity.outlookEventId,
          companyIds: activity.companyId ? [activity.companyId] : undefined,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        message?: string;
      } | null;
      if (!res.ok || data?.ok === false) {
        setSaveOutlookError(data?.message || "Could not link this Outlook meeting to SmartCRM.");
        return;
      }
      setOutlookEvents((curr) => curr.filter((item) => item.id !== activity.id));
      setSelectedId(null);
      setReloadTick((v) => v + 1);
      router.refresh();
    } catch {
      setSaveOutlookError("Network error while linking this Outlook meeting.");
    } finally {
      setSavingOutlookId(null);
    }
  }, [router]);

  const complete = useCallback(
    async (activity: CalendarActivity) => {
      if (pendingIds.includes(activity.id) || activity.completedAt) return;
      const previous = activities;
      const completedAt = new Date().toISOString();
      setPendingIds((current) => [...current, activity.id]);
      setActivities((current) =>
        current.map((item) => (item.id === activity.id ? { ...item, completedAt } : item)),
      );
      setSelectedId((current) => (current === activity.id ? null : current));
      try {
        const response = await fetch(`/api/calendar/activities/${activity.id}`, {
          method: "PATCH",
        });
        if (!response.ok) throw new Error("Complete failed");
      } catch {
        setActivities(previous);
        setSelectedId(activity.id);
      } finally {
        setPendingIds((current) => current.filter((id) => id !== activity.id));
      }
    },
    [activities, pendingIds],
  );

  const shift = (direction: -1 | 1) => {
    setAnchor((current) => {
      if (view === "day") return addDays(current, direction);
      if (view === "week" || view === "work_week") return addDays(current, direction * 7);
      return new Date(current.getFullYear(), current.getMonth() + direction, 1);
    });
  };

  const VIEW_OPTIONS: Array<{ id: CalendarView; label: string }> = [
    { id: "month", label: "Month" },
    { id: "work_week", label: "Work week" },
    { id: "week", label: "Week" },
    { id: "day", label: "Day" },
  ];

  return (
    <div className="relative flex min-h-0 flex-1 flex-col gap-3 px-4 py-3 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex border border-border bg-white">
            {VIEW_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={view === option.id}
                onClick={() => setView(option.id)}
                className={cn(
                  "px-3 py-1.5 text-xs",
                  view === option.id
                    ? "bg-foreground text-white"
                    : "text-muted-foreground hover:bg-muted",
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => shift(-1)}
              className="border border-border bg-white p-1.5 text-foreground hover:bg-muted"
              aria-label="Previous"
            >
              <ChevronLeft className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => setAnchor(new Date())}
              className="border border-border bg-white px-2.5 py-1.5 text-xs text-foreground hover:bg-muted"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => shift(1)}
              className="border border-border bg-white p-1.5 text-foreground hover:bg-muted"
              aria-label="Next"
            >
              <ChevronRight className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => setReloadTick((v) => v + 1)}
              className="inline-flex items-center gap-1.5 border border-border bg-white px-2.5 py-1.5 text-xs text-foreground hover:bg-muted"
              title="Refresh SmartCRM and Outlook calendar"
            >
              <RefreshCw className={cn("size-3.5", status === "loading" && "animate-spin")} />
              Sync Outlook
            </button>
            <p className="px-2 text-sm font-medium text-foreground">{periodLabel(view, anchor)}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="relative min-w-[12rem]">
            <Search
              className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              strokeWidth={1.75}
            />
            <input
              type="search"
              aria-label="Search calendar activities"
              value={search}
              onChange={(event) => {
                const value = event.target.value;
                setSearch(value);
                syncCalendarParams({ q: value });
              }}
              placeholder="Search calendar…"
              className="w-full border border-border bg-white py-1.5 pl-7 pr-7 text-xs text-foreground outline-none focus:border-primary/40"
            />
            {search ? (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  syncCalendarParams({ q: "" });
                }}
                aria-label="Clear search"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3" strokeWidth={2} />
              </button>
            ) : null}
          </div>

          {companyOptions.length > 0 ? (
            <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Company
              <select
                value={companyFilter}
                onChange={(event) => {
                  const value = event.target.value;
                  setCompanyFilter(value);
                  syncCalendarParams({ company: value });
                }}
                className={`${inputClass} max-w-[12rem]`}
              >
                <option value="">All</option>
                {companyOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Sector
            <select
              value={sector}
              onChange={(event) => setSector(event.target.value as CalendarSectorFilter)}
              className={inputClass}
            >
              <option value="all">All</option>
              {COMPANY_SECTOR_PRESETS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Type
            <select
              value={type}
              onChange={(event) => {
                const nextType = event.target.value as SmartActivityType | "all";
                setType(nextType);
                syncCalendarParams({ type: nextType });
              }}
              className={inputClass}
            >
              <option value="all">All</option>
              {SMART_ACTIVITY_TYPES.map((option) => (
                <option key={option} value={option}>
                  {smartActivityLabel(option)}
                </option>
              ))}
            </select>
          </label>
          <label className="inline-flex h-[30px] cursor-pointer items-center gap-1.5 border border-border bg-white px-2.5 text-xs text-foreground">
            <input
              type="checkbox"
              checked={showCompleted}
              onChange={(event) => setShowCompleted(event.target.checked)}
              className="size-3.5 accent-emerald-600"
            />
            Show completed
          </label>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex h-[30px] items-center gap-1.5 border border-upcycle-orange/30 bg-upcycle-orange px-3 text-xs font-semibold text-white transition-colors hover:bg-upcycle-orange/90"
          >
            <Plus className="size-3.5" strokeWidth={2} />
            New activity
          </button>
        </div>
      </div>

      <FilterTransparencyBar
        entityLabel="Activities in range"
        filteredCount={visibleCount}
        totalCount={combinedActivities.length}
        activeFilters={activeFilterChips}
        onClearAll={activeFilterChips.length > 0 ? handleClearAllCalendarFilters : undefined}
        className="border border-border"
      />

      {outlookNotice ? (
        <div
          className="flex flex-wrap items-center justify-between gap-3 border border-upcycle-orange/30 bg-upcycle-orange/[0.06] px-3 py-2 text-[13px] leading-snug text-carbon-blue"
          role="status"
        >
          <p>{outlookNotice.message}</p>
          {outlookNotice.canReconnect ? (
            <button
              type="button"
              onClick={() =>
                window.location.assign(
                  "/api/auth/m365/login?prompt=consent&returnTo=%2Factivities%3Fmode%3Dcalendar",
                )
              }
              className="inline-flex shrink-0 items-center border border-upcycle-orange bg-upcycle-orange px-3 py-1 text-xs font-semibold text-white hover:bg-upcycle-orange/90"
            >
              Reconnect Microsoft 365
            </button>
          ) : null}
        </div>
      ) : null}

      <section aria-label="All-day and to-do">
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          All-day / to-do
        </p>
        {floating.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {status === "loading" ? "Loading…" : "Nothing due in this view."}
          </p>
        ) : (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {floating.map((activity) => (
              <div
                key={activity.id}
                className="inline-flex shrink-0 items-center gap-2 border border-border bg-white px-2.5 py-1.5 text-xs"
              >
                <input
                  type="checkbox"
                  aria-label={`Complete ${activity.title}`}
                  disabled={pendingIds.includes(activity.id)}
                  onChange={() => void complete(activity)}
                  className="size-3.5 accent-[#1B4332]"
                />
                <button
                  type="button"
                  onClick={() => setSelectedId(activity.id)}
                  className="text-left"
                >
                  <span className="font-medium text-foreground">{activity.title}</span>
                  <span className="ml-2 text-muted-foreground">
                    {smartActivityLabel(activity.type)}
                    {activity.company ? ` · ${activity.company.name}` : ""}
                  </span>
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="min-h-0 flex-1 overflow-auto border border-border bg-white">
        {status === "error" ? (
          <p className="p-4 text-sm text-foreground">The calendar could not load.</p>
        ) : view === "month" ? (
          <MonthGrid
            anchor={anchor}
            activities={timed}
            onSelectDay={(day) => {
              setAnchor(day);
              setView("day");
            }}
            onOpen={setSelectedId}
          />
        ) : (
          <TimeGrid
            days={
              view === "day"
                ? [startOfDay(anchor)]
                : view === "work_week"
                  ? daysInRange(startOfWeek(anchor), 5)
                  : daysInRange(startOfWeek(anchor), 7)
            }
            activities={timed}
            onOpen={setSelectedId}
          />
        )}
      </section>

      {selected ? (
        <ActivityDetail
          key={selected.id}
          activity={selected}
          pending={
            pendingIds.includes(selected.id) ||
            Boolean(selected.outlookEventId && savingOutlookId === selected.outlookEventId)
          }
          saveError={saveOutlookError}
          onClose={() => {
            setSelectedId(null);
            setSaveOutlookError(null);
          }}
          onComplete={() => void complete(selected)}
          onSaveOutlook={() => void saveOutlookEvent(selected)}
        />
      ) : null}

      <ActivityCreateWizard
        key={`cal-${dateKey(anchor)}`}
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={() => {
          setCreateOpen(false);
          setReloadTick((v) => v + 1);
          router.refresh();
        }}
        companies={companies}
        pipelines={pipelines}
        preset={{
          ActivityType: "Teams Meeting",
          ActivityDate: `${dateKey(anchor)}T09:00:00`,
        }}
        defaultOwner={user}
        assignableUsers={assignableUsers}
      />
    </div>
  );
}

function periodLabel(view: CalendarView, anchor: Date): string {
  if (view === "month") {
    return anchor.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  }
  if (view === "day") {
    return anchor.toLocaleDateString("en-GB", {
      weekday: "long",
      day: "numeric",
      month: "short",
    });
  }
  const start = startOfWeek(anchor);
  const end = addDays(start, view === "work_week" ? 4 : 6);
  const startLabel = formatShortDate(start);
  const endLabel = formatDate(end);
  return `${startLabel} – ${endLabel}`;
}

function MonthGrid({
  anchor,
  activities,
  onSelectDay,
  onOpen,
}: {
  anchor: Date;
  activities: CalendarActivity[];
  onSelectDay: (day: Date) => void;
  onOpen: (id: string) => void;
}) {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const days = daysInRange(startOfWeek(first), 42);
  const today = dateKey(new Date());
  const weeks = Array.from({ length: 6 }, (_, index) => days.slice(index * 7, index * 7 + 7));

  return (
    <div>
      <div className="grid grid-cols-7 border-b border-border text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        {WEEKDAYS.map((label) => (
          <div key={label} className="px-2 py-2">
            {label}
          </div>
        ))}
      </div>
      {weeks.map((week) => {
        const banners = activities
          .filter((activity) => isBannerCalendarActivity(activity))
          .map((activity) => ({ activity, span: spanForDays(activity, week) }))
          .filter((item): item is { activity: CalendarActivity; span: { start: number; span: number } } =>
            Boolean(item.span),
          );
        return (
          <div key={dateKey(week[0] ?? new Date())} className="border-b border-border">
            <div className="grid grid-cols-7">
              {week.map((day) => {
                const key = dateKey(day);
                const outside = day.getMonth() !== anchor.getMonth();
                return (
                  <div key={key} className={cn("px-1.5 pt-1.5", outside && "bg-muted/40")}>
                    <button
                      type="button"
                      onClick={() => onSelectDay(day)}
                      className={cn(
                        "inline-flex size-6 items-center justify-center text-xs",
                        key === today && "bg-foreground text-white",
                      )}
                    >
                      {day.getDate()}
                    </button>
                  </div>
                );
              })}
            </div>
            {banners.slice(0, 2).map(({ activity, span }) => (
              <div key={activity.id} className="grid grid-cols-7 px-1 pb-1">
                <div style={{ gridColumn: `${span.start + 1} / span ${span.span}` }}>
                  <EventButton activity={activity} onOpen={onOpen} banner />
                </div>
              </div>
            ))}
            <div className="grid grid-cols-7">
              {week.map((day) => {
                const key = dateKey(day);
                const blocks = activities.filter(
                  (activity) =>
                    !isBannerCalendarActivity(activity) && activityDateKey(activity.startDate) === key,
                );
                return (
                  <div key={key} className="flex min-h-20 flex-col gap-1 px-1 pb-1.5">
                    {blocks.slice(0, 3).map((activity) => (
                      <EventButton key={activity.id} activity={activity} onOpen={onOpen} />
                    ))}
                    {blocks.length > 3 ? (
                      <button
                        type="button"
                        onClick={() => onSelectDay(day)}
                        className="px-1.5 py-0.5 text-left text-[11px] font-semibold text-upcycle-orange hover:underline"
                      >
                        +{blocks.length - 3} more
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function TimeGrid({
  days,
  activities,
  onOpen,
}: {
  days: Date[];
  activities: CalendarActivity[];
  onOpen: (id: string) => void;
}) {
  const banners = activities.filter((activity) => isBannerCalendarActivity(activity));
  const blocks = activities.filter((activity) => !isBannerCalendarActivity(activity));
  const today = dateKey(new Date());

  return (
    <div className="min-w-[720px]">
      <div
        className="grid border-b border-border"
        style={{ gridTemplateColumns: `4rem repeat(${days.length}, minmax(0, 1fr))` }}
      >
        <div />
        {days.map((day) => (
          <div key={dateKey(day)} className="px-2 py-2 text-xs">
            <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
              {WEEKDAYS[(day.getDay() + 6) % 7]}
            </p>
            <p className={cn("font-medium", dateKey(day) === today && "text-primary")}>
              {day.getDate()}
            </p>
          </div>
        ))}
      </div>
      {banners.map((activity) => {
        const span = spanForDays(activity, days);
        if (!span) return null;
        return (
          <div
            key={activity.id}
            className="grid border-b border-border/70"
            style={{ gridTemplateColumns: `4rem repeat(${days.length}, minmax(0, 1fr))` }}
          >
            <div />
            <div style={{ gridColumn: `${span.start + 2} / span ${span.span}` }} className="p-1">
              <EventButton activity={activity} onOpen={onOpen} banner />
            </div>
          </div>
        );
      })}
      <div
        className="grid"
        style={{ gridTemplateColumns: `4rem repeat(${days.length}, minmax(0, 1fr))` }}
      >
        <div>
          {HOURS.map((hour) => (
            <div key={hour} className="h-14 pr-2 text-right text-[11px] text-muted-foreground">
              {String(hour).padStart(2, "0")}:00
            </div>
          ))}
        </div>
        {days.map((day) => {
          const key = dateKey(day);
          const dayBlocks = blocks.filter((activity) => activityDateKey(activity.startDate) === key);
          const placed = layoutDayBlocks(dayBlocks);
          return (
            <div key={key} className="relative border-l border-border/70" style={{ height: HOURS.length * 56 }}>
              {HOURS.map((hour) => (
                <div key={hour} className="h-14 border-b border-border/50" />
              ))}
              {placed.map(({ activity, box, lane, laneCount }) => {
                const widthPct = 100 / laneCount;
                const leftPct = lane * widthPct;
                return (
                  <div
                    key={activity.id}
                    className="absolute px-0.5"
                    style={{
                      top: box.top,
                      height: box.height,
                      left: `${leftPct}%`,
                      width: `${widthPct}%`,
                    }}
                  >
                    <EventButton activity={activity} onOpen={onOpen} />
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function spanForDays(
  activity: CalendarActivity,
  days: Date[],
): { start: number; span: number } | null {
  let start = -1;
  let end = -1;
  days.forEach((day, index) => {
    if (!coversDay(activity, day)) return;
    if (start === -1) start = index;
    end = index;
  });
  if (start === -1) return null;
  return { start, span: end - start + 1 };
}

function blockPosition(activity: CalendarActivity): { top: number; height: number } {
  const start = activity.startDate ? new Date(activity.startDate) : new Date();
  const fallbackEnd = new Date(start.getTime() + 60 * 60_000);
  const end = activity.endDate ? new Date(activity.endDate) : fallbackEnd;
  const gridStart = HOUR_START * 60;
  const gridSpan = (HOUR_END - HOUR_START) * 60;
  const startMinutes = start.getHours() * 60 + start.getMinutes();
  const endMinutes =
    dateKey(end) === dateKey(start) ? end.getHours() * 60 + end.getMinutes() : HOUR_END * 60;
  const topMinutes = Math.min(Math.max(startMinutes, gridStart), gridStart + gridSpan - 30) - gridStart;
  const bottomMinutes = Math.max(endMinutes, startMinutes + 30);
  const heightMinutes = Math.min(gridSpan - topMinutes, Math.max(30, bottomMinutes - gridStart - topMinutes));
  const total = HOURS.length * 56;
  return {
    top: (topMinutes / gridSpan) * total,
    height: Math.max(28, (heightMinutes / gridSpan) * total),
  };
}

function layoutDayBlocks(
  activities: CalendarActivity[],
): Array<{
  activity: CalendarActivity;
  box: { top: number; height: number };
  lane: number;
  laneCount: number;
}> {
  const positioned = activities
    .map((activity) => {
      const box = blockPosition(activity);
      return { activity, box, start: box.top, end: box.top + box.height };
    })
    .sort((a, b) => a.start - b.start || b.end - a.end);

  const clusters: Array<typeof positioned> = [];
  for (const item of positioned) {
    const last = clusters[clusters.length - 1];
    if (!last || item.start >= Math.max(...last.map((entry) => entry.end))) {
      clusters.push([item]);
    } else {
      last.push(item);
    }
  }

  const result: Array<{
    activity: CalendarActivity;
    box: { top: number; height: number };
    lane: number;
    laneCount: number;
  }> = [];

  for (const cluster of clusters) {
    const laneEnds: number[] = [];
    const assigned = cluster.map((item) => {
      let lane = laneEnds.findIndex((endY) => endY <= item.start);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(item.end);
      } else {
        laneEnds[lane] = item.end;
      }
      return { item, lane };
    });
    const laneCount = Math.max(1, laneEnds.length);
    for (const entry of assigned) {
      result.push({
        activity: entry.item.activity,
        box: entry.item.box,
        lane: entry.lane,
        laneCount,
      });
    }
  }

  return result;
}

function EventButton({
  activity,
  onOpen,
  banner = false,
}: {
  activity: CalendarActivity;
  onOpen: (id: string) => void;
  banner?: boolean;
}) {
  const amount =
    activity.opportunity?.amount != null
      ? formatDealAmount(activity.opportunity.amount, activity.opportunity.currency)
      : null;
  return (
    <button
      type="button"
      onClick={() => onOpen(activity.id)}
      className={cn(
        "flex h-full w-full items-start justify-between gap-1.5 overflow-hidden border bg-white px-2 py-1 text-left text-[12px] leading-tight text-foreground",
        activity.outlookOnly
          ? "border-dashed border-upcycle-orange/50 bg-upcycle-orange/[0.05] border-l-[3px] border-l-upcycle-orange"
          : sectorBorderClass(activity.company?.sectorTag ?? null),
        activity.isAiProposed && "border-dashed opacity-80",
        banner && "bg-[#f7f7f8]",
      )}
    >
      <span className="min-w-0">
        <span className="block truncate font-medium">{activity.title}</span>
        {activity.outlookOnly ? (
          <span className="block truncate text-[10.5px] font-medium text-upcycle-orange">
            Only visible to you · Outlook
          </span>
        ) : activity.company ? (
          <span className="block truncate text-muted-foreground">{activity.company.name}</span>
        ) : null}
      </span>
      {amount ? (
        <span className="shrink-0 border border-border bg-white px-1 py-0.5 text-[11px] font-semibold">
          {amount}
        </span>
      ) : null}
    </button>
  );
}

function ActivityDetail({
  activity,
  pending,
  saveError,
  onClose,
  onComplete,
  onSaveOutlook,
}: {
  activity: CalendarActivity;
  pending: boolean;
  saveError: string | null;
  onClose: () => void;
  onComplete: () => void;
  onSaveOutlook: () => void;
}) {
  const [resolution, setResolution] = useState<SmartAssistResolution | null>(null);
  const [resolving, setResolving] = useState(false);
  const when = formatWhen(activity);
  const amount =
    activity.opportunity?.amount != null
      ? formatDealAmount(activity.opportunity.amount, activity.opportunity.currency)
      : null;

  return (
    <aside className="absolute inset-y-3 right-4 z-20 flex w-80 flex-col border border-border bg-white shadow-xl sm:right-6">
      <header className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {smartActivityLabel(activity.type)}
            {activity.isAiProposed ? " · Proposed" : ""}
          </p>
          <h2 className="text-sm font-semibold text-foreground">{activity.title}</h2>
        </div>
        <button type="button" onClick={onClose} className="text-xs text-muted-foreground hover:text-foreground">
          Close
        </button>
      </header>
      <div className="flex flex-1 flex-col gap-3 px-4 py-3 text-sm text-foreground">
        <p>{when}</p>
        {activity.event ? (
          <div className="grid gap-1.5 border-l-2 border-border pl-3">
            {activity.event.location ? <p>{activity.event.location}</p> : null}
            {activity.event.organizer ? (
              <p className="text-muted-foreground">Organised by {activity.event.organizer}</p>
            ) : null}
            {activity.event.website ? (
              <a
                href={activity.event.website}
                target="_blank"
                rel="noreferrer"
                className="truncate text-xs text-upcycle-orange hover:underline"
              >
                Event page ↗
              </a>
            ) : null}
            {activity.event.objective ? (
              <p>
                <span className="text-muted-foreground">Why we go · </span>
                {activity.event.objective}
              </p>
            ) : null}
            {activity.event.themes.length ? (
              <p className="text-xs text-muted-foreground">{activity.event.themes.join(" · ")}</p>
            ) : null}
          </div>
        ) : null}
        {activity.event && !activity.company ? null : (
          <p>
            <span className="text-muted-foreground">Company · </span>
            {activity.company?.name ?? "No company linked"}
          </p>
        )}
        {activity.opportunity ? (
          <p>
            <span className="text-muted-foreground">Opportunity · </span>
            {activity.opportunity.title}
            {amount ? ` · ${amount}` : ""}
          </p>
        ) : null}
        {activity.outlookAttendees && activity.outlookAttendees.length > 0 ? (
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Attendees ({activity.outlookAttendees.length})
            </p>
            <ul className="mt-1 space-y-0.5 text-xs text-foreground/80">
              {activity.outlookAttendees.slice(0, 6).map((person) => (
                <li key={person.email} className="truncate">
                  {person.name}
                  {person.name !== person.email ? ` (${person.email})` : ""}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {!activity.company && !activity.event && activity.title.trim() ? (
          resolution ? (
            <SmartAssistResolutionCard
              resolution={resolution}
              onDismiss={() => setResolution(null)}
            />
          ) : (
            <button
              type="button"
              disabled={resolving}
              onClick={() => {
                setResolving(true);
                void fetch("/api/smartassist/omni-resolve", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    taskDescription: activity.title,
                    dateLimit: activity.startDate ?? undefined,
                  }),
                })
                  .then(async (response) => {
                    if (!response.ok) throw new Error("resolve failed");
                    const payload = (await response.json()) as {
                      resolution?: SmartAssistResolution;
                    };
                    if (!payload.resolution) throw new Error("empty resolution");
                    setResolution(payload.resolution);
                  })
                  .catch(() => undefined)
                  .finally(() => setResolving(false));
              }}
              className="border border-border bg-white px-2.5 py-2 text-left text-xs font-medium"
            >
              {resolving ? "Looking through mail, files and Teams…" : "Ask SmartAssist what we already know"}
            </button>
          )
        ) : null}
      </div>
      <footer className="flex flex-col gap-2 border-t border-border px-4 py-3">
        {activity.teamsJoinUrl ? (
          <a
            href={activity.teamsJoinUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex w-full items-center justify-center gap-1.5 border border-carbon-blue/20 bg-white px-3 py-2 text-xs font-semibold text-carbon-blue hover:border-upcycle-orange hover:text-upcycle-orange"
          >
            <Video className="size-3.5" strokeWidth={2} />
            Join Teams meeting
          </a>
        ) : null}
        {activity.outlookOnly ? (
          <>
            {saveError ? (
              <p className="border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] text-red-900">
                {saveError}
              </p>
            ) : null}
            <button
              type="button"
              disabled={pending}
              onClick={onSaveOutlook}
              className="inline-flex w-full items-center justify-center gap-1.5 bg-upcycle-orange px-3 py-2 text-xs font-semibold text-white hover:bg-upcycle-orange/90 disabled:opacity-50"
            >
              <Download className="size-3.5" strokeWidth={2} />
              {pending ? "Linking…" : "Link to SmartCRM"}
            </button>
          </>
        ) : (
          <div className="flex gap-2">
            <Link
              href={`/activities/${encodeURIComponent(activity.trackingId || activity.id)}`}
              className="inline-flex flex-1 items-center justify-center gap-1 border border-carbon-blue/15 bg-white px-3 py-2 text-xs font-semibold text-carbon-blue hover:border-upcycle-orange hover:text-upcycle-orange"
            >
              Open workspace
              <ArrowUpRight className="size-3.5" strokeWidth={2} />
            </Link>
            <button
              type="button"
              disabled={pending || Boolean(activity.completedAt)}
              onClick={onComplete}
              className="flex-1 bg-foreground px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
            >
              {activity.completedAt ? "Completed" : "Complete"}
            </button>
          </div>
        )}
      </footer>
    </aside>
  );
}

function formatWhen(activity: CalendarActivity): string {
  if (!activity.startDate) return "No date";
  const start = new Date(activity.startDate);
  if (isBannerCalendarActivity(activity)) {
    const end = activity.endDate ? new Date(activity.endDate) : start;
    const startLabel = formatShortDate(start);
    const endLabel = formatShortDate(end);
    if (isAllDayActivityType(activity.type)) {
      return startLabel === endLabel ? `${startLabel} · all day` : `${startLabel} – ${endLabel} · all day`;
    }
    return startLabel === endLabel ? `${startLabel}` : `${startLabel} – ${endLabel}`;
  }
  const time = formatTime(start);
  const day = start.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  return `${day} · ${time}`;
}
