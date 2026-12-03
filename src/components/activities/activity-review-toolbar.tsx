"use client";

import { useEffect, useId, useMemo, useRef, useState, type RefObject } from "react";
import {
  Bookmark,
  CalendarRange,
  ChevronDown,
  Layers,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { ActivitiesColumnsControl } from "@/components/activities/activities-columns-control";
import { FilterTransparencyBar } from "@/components/ui/filter-transparency-bar";
import { RegionalDateInput } from "@/components/ui/regional-inputs";
import { WorkspaceModeNav } from "@/components/ui/workspace-mode-nav";
import {
  ACTION_STATUSES,
  ACTIVITY_PRIORITIES,
  ACTIVITY_TYPES,
  type ActionOutcome,
  type ActionStatus,
  type ActivityPriority,
  type ActivityType,
} from "@/types/activity";
import type { Company } from "@/types/company";
import type { PipelineRow } from "@/types/pipeline";
import type { FilterSummaryChip } from "@/types/workspace-filters";
import {
  ACTIVITY_DATE_PRESETS,
  ACTIVITY_FLAG_OPTIONS,
  ACTIVITY_GROUP_OPTIONS,
  ACTIVITY_SCOPES,
  COMPANY_UNLINKED,
  OWNER_SPECIAL,
  type ActivityDateField,
  type ActivityDatePreset,
  type ActivityFlagFilter,
  type ActivityGroupBy,
  type ActivityQueryState,
  type ActivityReviewRow,
  type ActivityScope,
} from "@/lib/activity-query";
import type {
  ActivityListColumnVisibility,
  ActivityListOptionalColumnId,
} from "@/lib/activity-list-columns";
import type { ActivitySavedView } from "@/lib/activity-saved-views";

type Option = { value: string; label: string; count?: number };

type ActivityReviewToolbarProps = {
  state: ActivityQueryState;
  onPatch: (patch: Partial<ActivityQueryState>) => void;
  onResetAll: () => void;
  scopeCounts: Record<ActivityScope, number>;
  allRows: ActivityReviewRow[];
  filteredCount: number;
  activeFilterChips: FilterSummaryChip[];
  companies: Company[];
  pipelines: PipelineRow[];
  contacts: Array<{ id: string; label: string }>;
  projects: Array<{ id: string; label: string }>;
  ownerNames: string[];
  columnVisibility: ActivityListColumnVisibility;
  onColumnVisibilityChange: (id: ActivityListOptionalColumnId, visible: boolean) => void;
  savedViews: ActivitySavedView[];
  onApplySavedView: (view: ActivitySavedView) => void;
  onSaveCurrentView: (name: string) => void;
  onDeleteSavedView: (id: string) => void;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  showColumnsControl?: boolean;
};

const OUTCOME_OPTIONS: Exclude<ActionOutcome, "">[] = [
  "Positive",
  "Neutral",
  "Negative",
  "Pending",
];

function useClickOutside(
  ref: RefObject<HTMLDivElement | null>,
  open: boolean,
  onClose: () => void,
) {
  useEffect(() => {
    if (!open) return;
    const handler = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [ref, open, onClose]);
}

function SearchableFacetMenu({
  label,
  options,
  mode,
  selectedSingle,
  selectedMulti,
  onSelectSingle,
  onToggleMulti,
  onClear,
  align = "left",
}: {
  label: string;
  options: Option[];
  mode: "single" | "multi";
  selectedSingle?: string;
  selectedMulti?: string[];
  onSelectSingle?: (value: string) => void;
  onToggleMulti?: (value: string) => void;
  onClear: () => void;
  align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  useClickOutside(rootRef, open, () => {
    setOpen(false);
    setQuery("");
  });

  const multiSet = useMemo(() => new Set(selectedMulti ?? []), [selectedMulti]);
  const isActive =
    mode === "multi" ? multiSet.size > 0 : Boolean(selectedSingle);

  const buttonLabel = (() => {
    if (mode === "multi") {
      if (multiSet.size === 0) return label;
      if (multiSet.size === 1) {
        const only = selectedMulti?.[0] ?? "";
        return options.find((o) => o.value === only)?.label ?? only;
      }
      return `${label} (${multiSet.size})`;
    }
    if (!selectedSingle) return label;
    return options.find((o) => o.value === selectedSingle)?.label ?? selectedSingle;
  })();

  const searchable = options.length >= 8;
  const q = query.trim().toLowerCase();
  const visible = q
    ? options.filter((opt) => opt.label.toLowerCase().includes(q))
    : options;

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={listId}
        onClick={() => {
          setOpen((curr) => {
            if (curr) setQuery("");
            return !curr;
          });
        }}
        className={`inline-flex h-8 items-center gap-1 border px-2.5 text-[12px] font-semibold transition-colors ${
          isActive
            ? "border-upcycle-orange/35 bg-upcycle-orange/[0.08] text-upcycle-orange"
            : "border-carbon-blue/12 bg-white text-carbon-blue/70 hover:border-carbon-blue/25 hover:text-carbon-blue"
        }`}
      >
        <span className="max-w-[9.5rem] truncate">{buttonLabel}</span>
        <ChevronDown className="size-3 shrink-0 opacity-60" strokeWidth={2} />
      </button>

      {open ? (
        <div
          id={listId}
          role="listbox"
          className={`absolute top-full z-50 mt-1 flex max-h-72 min-w-[13.5rem] max-w-[19rem] flex-col border border-carbon-blue/12 bg-white shadow-lg ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          {searchable ? (
            <div className="border-b border-carbon-blue/10 p-1.5">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-2 top-1/2 size-3 -translate-y-1/2 text-carbon-blue/45"
                  strokeWidth={1.75}
                />
                <input
                  type="search"
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={`Find ${label.toLowerCase()}…`}
                  aria-label={`Find ${label}`}
                  className="h-7 w-full border border-carbon-blue/12 bg-carbon-blue/[0.02] pl-6 pr-2 text-[12px] text-carbon-blue outline-none focus:border-upcycle-orange/40"
                />
              </div>
            </div>
          ) : null}

          <div className="overflow-y-auto py-1">
            {!q ? (
              <button
                type="button"
                role="option"
                aria-selected={!isActive}
                onClick={() => {
                  onClear();
                  if (mode === "single") {
                    setOpen(false);
                    setQuery("");
                  }
                }}
                className={`flex w-full items-center justify-between px-3 py-1.5 text-left text-[12px] transition-colors hover:bg-carbon-blue/[0.04] ${
                  !isActive ? "font-semibold text-carbon-blue" : "text-carbon-blue/65"
                }`}
              >
                <span>{mode === "multi" ? "Clear selection" : `All ${label.toLowerCase()}`}</span>
              </button>
            ) : null}

            {visible.map((opt) => {
              const selected =
                mode === "multi"
                  ? multiSet.has(opt.value)
                  : selectedSingle === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => {
                    if (mode === "multi") {
                      onToggleMulti?.(opt.value);
                    } else {
                      onSelectSingle?.(opt.value);
                      setOpen(false);
                      setQuery("");
                    }
                  }}
                  className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[12px] transition-colors hover:bg-carbon-blue/[0.04] ${
                    selected ? "font-semibold text-carbon-blue" : "text-carbon-blue/75"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {mode === "multi" ? (
                      <span
                        className={`inline-flex size-3.5 shrink-0 items-center justify-center border ${
                          selected
                            ? "border-upcycle-orange bg-upcycle-orange text-white"
                            : "border-carbon-blue/20 bg-white"
                        }`}
                        aria-hidden
                      >
                        {selected ? <span className="text-[10px]">✓</span> : null}
                      </span>
                    ) : null}
                    <span className="truncate">{opt.label}</span>
                  </span>
                  {opt.count !== undefined && opt.count > 0 ? (
                    <span className="shrink-0 tabular-nums text-[11px] text-carbon-blue/50">
                      {opt.count}
                    </span>
                  ) : null}
                </button>
              );
            })}

            {visible.length === 0 ? (
              <p className="px-3 py-2 text-[11px] text-carbon-blue/50">No matches</p>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function DateRangePopover({
  dateField,
  datePreset,
  dateFrom,
  dateTo,
  onPatch,
}: {
  dateField: ActivityDateField;
  datePreset: ActivityDatePreset;
  dateFrom: string;
  dateTo: string;
  onPatch: (patch: Partial<ActivityQueryState>) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useClickOutside(rootRef, open, () => setOpen(false));

  const isActive = Boolean(datePreset || dateFrom || dateTo);
  const label = useMemo(() => {
    if (!isActive) return "Date";
    const prefix = dateField === "due" ? "Due: " : "";
    if (datePreset === "custom" || (!datePreset && (dateFrom || dateTo))) {
      return `${prefix}${dateFrom || "…"} – ${dateTo || "…"}`;
    }
    const presetLabel =
      ACTIVITY_DATE_PRESETS.find((p) => p.id === datePreset)?.label ?? datePreset;
    return `${prefix}${presetLabel}`;
  }, [dateField, datePreset, dateFrom, dateTo, isActive]);

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((curr) => !curr)}
        className={`inline-flex h-8 items-center gap-1.5 border px-2.5 text-[12px] font-semibold transition-colors ${
          isActive
            ? "border-upcycle-orange/35 bg-upcycle-orange/[0.08] text-upcycle-orange"
            : "border-carbon-blue/12 bg-white text-carbon-blue/70 hover:border-carbon-blue/25 hover:text-carbon-blue"
        }`}
      >
        <CalendarRange className="size-3.5 shrink-0 opacity-75" strokeWidth={1.75} />
        <span className="max-w-[10rem] truncate">{label}</span>
        <ChevronDown className="size-3 shrink-0 opacity-60" strokeWidth={2} />
      </button>

      {open ? (
        <div className="absolute left-0 top-full z-50 mt-1 w-72 border border-carbon-blue/12 bg-white p-3 shadow-lg">
          <div className="flex items-center justify-between gap-2 pb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-carbon-blue/60">
              Filter by
            </span>
            <div className="inline-flex border border-carbon-blue/12 bg-carbon-blue/[0.02] p-0.5 text-[11px]">
              {(
                [
                  { id: "activity", label: "Activity date" },
                  { id: "due", label: "Due date" },
                ] as const
              ).map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => onPatch({ dateField: option.id })}
                  className={`px-2 py-0.5 font-semibold transition-colors ${
                    dateField === option.id
                      ? "bg-carbon-blue text-white"
                      : "text-carbon-blue/65 hover:text-carbon-blue"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1 border-y border-carbon-blue/10 py-2">
            {ACTIVITY_DATE_PRESETS.filter((p) => p.id !== "custom").map((preset) => {
              const selected = datePreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    onPatch({
                      datePreset: selected ? "" : preset.id,
                      dateFrom: "",
                      dateTo: "",
                    });
                    setOpen(false);
                  }}
                  className={`border px-2 py-1 text-left text-[12px] transition-colors ${
                    selected
                      ? "border-upcycle-orange/40 bg-upcycle-orange/[0.08] font-semibold text-upcycle-orange"
                      : "border-carbon-blue/10 text-carbon-blue/75 hover:border-carbon-blue/25 hover:bg-carbon-blue/[0.03]"
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <div className="mt-2.5 grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-carbon-blue/55">
                From
              </span>
              <RegionalDateInput
                value={dateFrom}
                onValueChange={(next) =>
                  onPatch({
                    datePreset: next || dateTo ? "custom" : "",
                    dateFrom: next,
                  })
                }
                className="mt-0.5 w-full border border-carbon-blue/15 bg-white px-2 py-1 text-[12px] text-carbon-blue outline-none focus:border-upcycle-orange/40"
              />
            </label>
            <label className="block">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-carbon-blue/55">
                To
              </span>
              <RegionalDateInput
                value={dateTo}
                onValueChange={(next) =>
                  onPatch({
                    datePreset: dateFrom || next ? "custom" : "",
                    dateTo: next,
                  })
                }
                className="mt-0.5 w-full border border-carbon-blue/15 bg-white px-2 py-1 text-[12px] text-carbon-blue outline-none focus:border-upcycle-orange/40"
              />
            </label>
          </div>

          {isActive ? (
            <button
              type="button"
              onClick={() => {
                onPatch({
                  datePreset: "",
                  dateFrom: "",
                  dateTo: "",
                  dateField: "activity",
                });
                setOpen(false);
              }}
              className="mt-2.5 text-[11px] font-semibold text-upcycle-orange hover:underline"
            >
              Clear date filter
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function MoreFiltersPopover({
  priorities,
  outcomes,
  flags,
  dealId,
  contactId,
  projectId,
  dealOptions,
  contactOptions,
  projectOptions,
  onPatch,
}: {
  priorities: ActivityPriority[];
  outcomes: Exclude<ActionOutcome, "">[];
  flags: ActivityFlagFilter[];
  dealId: string;
  contactId: string;
  projectId: string;
  dealOptions: Option[];
  contactOptions: Option[];
  projectOptions: Option[];
  onPatch: (patch: Partial<ActivityQueryState>) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useClickOutside(rootRef, open, () => setOpen(false));

  const count =
    priorities.length +
    outcomes.length +
    flags.length +
    (dealId ? 1 : 0) +
    (contactId ? 1 : 0) +
    (projectId ? 1 : 0);

  const toggle = <T extends string>(list: T[], item: T): T[] =>
    list.includes(item) ? list.filter((v) => v !== item) : [...list, item];

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((curr) => !curr)}
        className={`inline-flex h-8 items-center gap-1.5 border px-2.5 text-[12px] font-semibold transition-colors ${
          count > 0
            ? "border-upcycle-orange/35 bg-upcycle-orange/[0.08] text-upcycle-orange"
            : "border-carbon-blue/12 bg-white text-carbon-blue/70 hover:border-carbon-blue/25 hover:text-carbon-blue"
        }`}
      >
        <SlidersHorizontal className="size-3.5 shrink-0 opacity-75" strokeWidth={1.75} />
        <span>{count > 0 ? `Filters (${count})` : "More filters"}</span>
        <ChevronDown className="size-3 shrink-0 opacity-60" strokeWidth={2} />
      </button>

      {open ? (
        <div className="absolute right-0 top-full z-50 mt-1 max-h-[75vh] w-72 overflow-y-auto border border-carbon-blue/12 bg-white p-3 shadow-lg">
          {dealOptions.length > 0 || contactOptions.length > 0 || projectOptions.length > 0 ? (
            <div className="mb-3 space-y-2 border-b border-carbon-blue/10 pb-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-carbon-blue/55">
                Linked records
              </p>
              {contactOptions.length > 0 ? (
                <label className="block text-[11px] text-carbon-blue/65">
                  Contact
                  <select
                    value={contactId}
                    onChange={(e) => onPatch({ contactId: e.target.value })}
                    className="mt-0.5 h-7 w-full border border-carbon-blue/15 bg-white px-2 text-[12px] text-carbon-blue outline-none focus:border-upcycle-orange/40"
                  >
                    <option value="">All contacts</option>
                    {contactOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {dealOptions.length > 0 ? (
                <label className="block text-[11px] text-carbon-blue/65">
                  Opportunity
                  <select
                    value={dealId}
                    onChange={(e) => onPatch({ dealId: e.target.value })}
                    className="mt-0.5 h-7 w-full border border-carbon-blue/15 bg-white px-2 text-[12px] text-carbon-blue outline-none focus:border-upcycle-orange/40"
                  >
                    <option value="">All opportunities</option>
                    {dealOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              {projectOptions.length > 0 ? (
                <label className="block text-[11px] text-carbon-blue/65">
                  Project
                  <select
                    value={projectId}
                    onChange={(e) => onPatch({ projectId: e.target.value })}
                    className="mt-0.5 h-7 w-full border border-carbon-blue/15 bg-white px-2 text-[12px] text-carbon-blue outline-none focus:border-upcycle-orange/40"
                  >
                    <option value="">All projects</option>
                    {projectOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
            </div>
          ) : null}

          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-carbon-blue/55">
              Priority
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {ACTIVITY_PRIORITIES.map((priority) => {
                const selected = priorities.includes(priority);
                return (
                  <button
                    key={priority}
                    type="button"
                    onClick={() => onPatch({ priorities: toggle(priorities, priority) })}
                    className={`border px-2 py-0.5 text-[12px] transition-colors ${
                      selected
                        ? "border-upcycle-orange/40 bg-upcycle-orange/[0.08] font-semibold text-upcycle-orange"
                        : "border-carbon-blue/12 text-carbon-blue/70 hover:border-carbon-blue/25"
                    }`}
                  >
                    {priority}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-3 border-t border-carbon-blue/10 pt-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-carbon-blue/55">
              Outcome
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {OUTCOME_OPTIONS.map((outcome) => {
                const selected = outcomes.includes(outcome);
                return (
                  <button
                    key={outcome}
                    type="button"
                    onClick={() => onPatch({ outcomes: toggle(outcomes, outcome) })}
                    className={`border px-2 py-0.5 text-[12px] transition-colors ${
                      selected
                        ? "border-upcycle-orange/40 bg-upcycle-orange/[0.08] font-semibold text-upcycle-orange"
                        : "border-carbon-blue/12 text-carbon-blue/70 hover:border-carbon-blue/25"
                    }`}
                  >
                    {outcome}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-3 border-t border-carbon-blue/10 pt-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-carbon-blue/55">
              Signals & sources
            </p>
            <div className="mt-1.5 flex flex-col gap-1">
              {ACTIVITY_FLAG_OPTIONS.map((flag) => {
                const selected = flags.includes(flag.id);
                return (
                  <button
                    key={flag.id}
                    type="button"
                    onClick={() => onPatch({ flags: toggle(flags, flag.id) })}
                    className={`flex items-center gap-2 py-1 text-left text-[12px] transition-colors ${
                      selected ? "font-semibold text-carbon-blue" : "text-carbon-blue/75 hover:text-carbon-blue"
                    }`}
                  >
                    <span
                      className={`inline-flex size-3.5 shrink-0 items-center justify-center border ${
                        selected
                          ? "border-upcycle-orange bg-upcycle-orange text-white"
                          : "border-carbon-blue/20 bg-white"
                      }`}
                      aria-hidden
                    >
                      {selected ? <span className="text-[10px]">✓</span> : null}
                    </span>
                    {flag.label}
                  </button>
                );
              })}
            </div>
          </div>

          {count > 0 ? (
            <button
              type="button"
              onClick={() =>
                onPatch({
                  priorities: [],
                  outcomes: [],
                  flags: [],
                  dealId: "",
                  contactId: "",
                  projectId: "",
                })
              }
              className="mt-3 text-[11px] font-semibold text-upcycle-orange hover:underline"
            >
              Clear extra filters
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function SavedViewsMenu({
  views,
  onApply,
  onSave,
  onDelete,
}: {
  views: ActivitySavedView[];
  onApply: (view: ActivitySavedView) => void;
  onSave: (name: string) => void;
  onDelete: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draftName, setDraftName] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  useClickOutside(rootRef, open, () => setOpen(false));

  const customViews = views.filter((v) => !v.builtIn);
  const builtInViews = views.filter((v) => v.builtIn);

  const handleSave = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = draftName.trim();
    if (!trimmed) return;
    onSave(trimmed);
    setDraftName("");
    setOpen(false);
  };

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((curr) => !curr)}
        className="inline-flex h-8 items-center gap-1.5 border border-carbon-blue/12 bg-white px-2.5 text-[12px] font-semibold text-carbon-blue/70 transition-colors hover:border-carbon-blue/25 hover:text-carbon-blue"
      >
        <Bookmark className="size-3.5 shrink-0 opacity-75" strokeWidth={1.75} />
        <span>Views</span>
        <ChevronDown className="size-3 shrink-0 opacity-60" strokeWidth={2} />
      </button>

      {open ? (
        <div className="absolute right-0 top-full z-50 mt-1 w-64 border border-carbon-blue/12 bg-white py-2 shadow-lg">
          <form onSubmit={handleSave} className="border-b border-carbon-blue/10 px-3 pb-2.5">
            <label className="block text-[10px] font-bold uppercase tracking-wider text-carbon-blue/55">
              Save current filter as view
            </label>
            <div className="mt-1.5 flex gap-1.5">
              <input
                type="text"
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                placeholder="e.g. Q4 customer visits…"
                className="h-7 min-w-0 flex-1 border border-carbon-blue/15 px-2 text-[12px] text-carbon-blue outline-none focus:border-upcycle-orange/40"
              />
              <button
                type="submit"
                disabled={!draftName.trim()}
                className="h-7 shrink-0 border border-upcycle-orange/30 bg-upcycle-orange px-2.5 text-[11px] font-semibold text-white disabled:opacity-40"
              >
                Save
              </button>
            </div>
          </form>

          {customViews.length > 0 ? (
            <div className="border-b border-carbon-blue/10 py-1.5">
              <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-wider text-carbon-blue/50">
                My saved views
              </p>
              {customViews.map((view) => (
                <div
                  key={view.id}
                  className="flex items-center justify-between gap-1 px-3 py-1 hover:bg-carbon-blue/[0.04]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      onApply(view);
                      setOpen(false);
                    }}
                    className="min-w-0 flex-1 truncate text-left text-[12px] font-medium text-carbon-blue"
                  >
                    {view.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(view.id)}
                    aria-label={`Delete view ${view.name}`}
                    className="p-1 text-carbon-blue/40 hover:text-thermal-red"
                  >
                    <Trash2 className="size-3" strokeWidth={1.75} />
                  </button>
                </div>
              ))}
            </div>
          ) : null}

          <div className="pt-1.5">
            <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-wider text-carbon-blue/50">
              Quick views
            </p>
            {builtInViews.map((view) => (
              <button
                key={view.id}
                type="button"
                onClick={() => {
                  onApply(view);
                  setOpen(false);
                }}
                className="block w-full truncate px-3 py-1.5 text-left text-[12px] text-carbon-blue/80 hover:bg-carbon-blue/[0.04] hover:text-carbon-blue"
              >
                {view.name}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function ActivityReviewToolbar({
  state,
  onPatch,
  onResetAll,
  scopeCounts,
  allRows,
  filteredCount,
  activeFilterChips,
  companies,
  pipelines,
  contacts,
  projects,
  ownerNames,
  columnVisibility,
  onColumnVisibilityChange,
  savedViews,
  onApplySavedView,
  onSaveCurrentView,
  onDeleteSavedView,
  searchInputRef,
  showColumnsControl = true,
}: ActivityReviewToolbarProps) {
  const { types: selectedTypes } = state;

  // Precompute quick counts for Type and Status options across allRows
  const typeOptions = useMemo<Option[]>(() => {
    const counts = new Map<string, number>();
    for (const row of allRows) {
      counts.set(row.activity.ActivityType, (counts.get(row.activity.ActivityType) ?? 0) + 1);
    }
    return ACTIVITY_TYPES.map((type) => ({
      value: type,
      label: type,
      count: counts.get(type) ?? 0,
    })).filter((opt) => opt.count > 0 || selectedTypes.includes(opt.value as ActivityType));
  }, [allRows, selectedTypes]);

  const statusOptions = useMemo<Option[]>(() => {
    const counts = new Map<string, number>();
    for (const row of allRows) {
      counts.set(row.activity.ActionStatus, (counts.get(row.activity.ActionStatus) ?? 0) + 1);
    }
    return ACTION_STATUSES.map((status) => ({
      value: status,
      label: status,
      count: counts.get(status) ?? 0,
    }));
  }, [allRows]);

  const ownerOptions = useMemo<Option[]>(() => {
    const counts = new Map<string, number>();
    let unassignedCount = 0;
    for (const row of allRows) {
      if (!row.activity.ActivityOwner?.Title?.trim()) {
        unassignedCount += 1;
      } else {
        const name = row.activity.ActivityOwner.Title.trim();
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
    }
    return [
      { value: OWNER_SPECIAL.ME, label: "Assigned to me" },
      { value: OWNER_SPECIAL.SHARED_WITH_ME, label: "Shared with me" },
      { value: OWNER_SPECIAL.UNASSIGNED, label: "Unassigned", count: unassignedCount },
      ...ownerNames.map((name) => ({
        value: name,
        label: name,
        count: counts.get(name) ?? 0,
      })),
    ];
  }, [allRows, ownerNames]);

  const companyOptions = useMemo<Option[]>(() => {
    const counts = new Map<string, number>();
    let unlinkedCount = 0;
    for (const row of allRows) {
      if (row.companyId) {
        counts.set(row.companyId, (counts.get(row.companyId) ?? 0) + 1);
      } else if (!row.activity.Company?.Title && !row.dealId && !row.activity.ProjectId) {
        unlinkedCount += 1;
      }
    }
    return [
      { value: COMPANY_UNLINKED, label: "Unlinked activities", count: unlinkedCount },
      ...companies
        .map((c) => ({
          value: c.CompanyID,
          label: c.Title,
          count: counts.get(c.CompanyID) ?? 0,
        }))
        .sort((a, b) => (b.count ?? 0) - (a.count ?? 0) || a.label.localeCompare(b.label)),
    ];
  }, [allRows, companies]);

  const dealOptions = useMemo<Option[]>(() => {
    const counts = new Map<string, number>();
    for (const row of allRows) {
      if (row.dealId) counts.set(row.dealId, (counts.get(row.dealId) ?? 0) + 1);
    }
    return pipelines
      .map((p) => ({
        value: p.id,
        label: `${p.assetName} (${p.id})`,
        count: counts.get(p.id) ?? 0,
      }))
      .sort((a, b) => (b.count ?? 0) - (a.count ?? 0) || a.label.localeCompare(b.label));
  }, [allRows, pipelines]);

  const contactOptions = useMemo<Option[]>(
    () => contacts.map((c) => ({ value: c.id, label: c.label })),
    [contacts],
  );

  const projectOptions = useMemo<Option[]>(
    () => projects.map((p) => ({ value: p.id, label: p.label })),
    [projects],
  );

  const toggleMulti = <T extends string>(current: T[], value: T): T[] =>
    current.includes(value)
      ? current.filter((v) => v !== value)
      : [...current, value];

  return (
    <div className="flex flex-col border-b border-carbon-blue/10">
      {/* Row 1: Scope lenses + Saved Views + Group By + Columns */}
      <div className="flex flex-col gap-3 border-b border-carbon-blue/8 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <WorkspaceModeNav
          ariaLabel="Activity scope views"
          items={ACTIVITY_SCOPES.map((scope) => ({
            id: scope.id,
            label: scope.label,
            count: scopeCounts[scope.id],
          }))}
          active={state.scope}
          onChange={(id) => onPatch({ scope: id as ActivityScope })}
        />

        <div className="flex flex-wrap items-center gap-2">
          <SavedViewsMenu
            views={savedViews}
            onApply={onApplySavedView}
            onSave={onSaveCurrentView}
            onDelete={onDeleteSavedView}
          />

          <label className="inline-flex h-8 items-center gap-1.5 border border-carbon-blue/12 bg-white px-2 text-[12px] font-semibold text-carbon-blue/70">
            <Layers className="size-3.5 shrink-0 opacity-75" strokeWidth={1.75} />
            <span className="sr-only">Group activities by</span>
            <select
              value={state.groupBy}
              onChange={(e) => onPatch({ groupBy: e.target.value as ActivityGroupBy })}
              aria-label="Group activities by"
              className="bg-transparent pr-1 text-[12px] font-semibold text-carbon-blue outline-none"
            >
              {ACTIVITY_GROUP_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.id === "none" ? "Group: None" : `Group: ${opt.label}`}
                </option>
              ))}
            </select>
          </label>

          {showColumnsControl ? (
            <ActivitiesColumnsControl
              visibility={columnVisibility}
              onChange={onColumnVisibilityChange}
            />
          ) : null}
        </div>
      </div>

      {/* Row 2: Instant full-field search + Composable Facet Dropdowns */}
      <div className="flex flex-wrap items-center gap-2 bg-carbon-blue/[0.02] px-4 py-2.5 sm:px-5">
        <div className="relative min-w-[14rem] flex-1 sm:max-w-sm">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-carbon-blue/45"
            strokeWidth={1.75}
          />
          <input
            ref={searchInputRef}
            type="search"
            aria-label="Search all activities"
            value={state.search}
            onChange={(e) => onPatch({ search: e.target.value })}
            placeholder="Search subject, notes, company, contact, deal, ACT-ID… (/)"
            className="h-8 w-full border border-carbon-blue/15 bg-white pl-8 pr-7 text-[12px] text-carbon-blue outline-none transition-colors placeholder:text-carbon-blue/45 focus:border-upcycle-orange/45 focus:ring-1 focus:ring-upcycle-orange/20"
          />
          {state.search ? (
            <button
              type="button"
              onClick={() => onPatch({ search: "" })}
              aria-label="Clear search"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-carbon-blue/45 hover:text-carbon-blue"
            >
              <X className="size-3.5" strokeWidth={2} />
            </button>
          ) : null}
        </div>

        <SearchableFacetMenu
          label="Type"
          mode="multi"
          options={typeOptions}
          selectedMulti={state.types}
          onToggleMulti={(value) =>
            onPatch({ types: toggleMulti(state.types, value as ActivityType) })
          }
          onClear={() => onPatch({ types: [] })}
        />

        <SearchableFacetMenu
          label="Status"
          mode="multi"
          options={statusOptions}
          selectedMulti={state.statuses}
          onToggleMulti={(value) =>
            onPatch({ statuses: toggleMulti(state.statuses, value as ActionStatus) })
          }
          onClear={() => onPatch({ statuses: [] })}
        />

        <SearchableFacetMenu
          label="Owner"
          mode="multi"
          options={ownerOptions}
          selectedMulti={state.owners}
          onToggleMulti={(value) =>
            onPatch({ owners: toggleMulti(state.owners, value) })
          }
          onClear={() => onPatch({ owners: [] })}
        />

        <SearchableFacetMenu
          label="Company"
          mode="single"
          options={companyOptions}
          selectedSingle={state.companyId}
          onSelectSingle={(value) => onPatch({ companyId: value })}
          onClear={() => onPatch({ companyId: "" })}
        />

        <DateRangePopover
          dateField={state.dateField}
          datePreset={state.datePreset}
          dateFrom={state.dateFrom}
          dateTo={state.dateTo}
          onPatch={onPatch}
        />

        <MoreFiltersPopover
          priorities={state.priorities}
          outcomes={state.outcomes}
          flags={state.flags}
          dealId={state.dealId}
          contactId={state.contactId}
          projectId={state.projectId}
          dealOptions={dealOptions}
          contactOptions={contactOptions}
          projectOptions={projectOptions}
          onPatch={onPatch}
        />
      </div>

      {/* Row 3: Always-on AD-001 Filter Transparency Bar */}
      <FilterTransparencyBar
        entityLabel="Activities"
        filteredCount={filteredCount}
        totalCount={allRows.length}
        activeFilters={activeFilterChips}
        onClearAll={activeFilterChips.length > 0 ? onResetAll : undefined}
        className="border-b-0 px-4 sm:px-5"
      />
    </div>
  );
}
