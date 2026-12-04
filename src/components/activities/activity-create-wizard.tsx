"use client";

import { formatDate } from "@/lib/regional-format-preference";
import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { ACTIVITY_TYPE_OPTIONS } from "@/components/activities/activity-type-icon";
import type { AuthUser } from "@/types/auth";
import type { Company, SharePointPerson } from "@/types/company";
import type { PipelineRow } from "@/types/pipeline";
import type {
  CreateActivityInput,
  ActivityPriority,
  MeetingSlotOption,
  SmartActivityType,
  SmartAssistAssessment,
} from "@/types/activity";
import {
  ACTIVITY_PRIORITIES,
  isAllDayActivityType,
  SMART_ACTIVITY_DISPLAY,
  toSmartActivityType,
} from "@/types/activity";
import {
  combineDurationMinutes,
  defaultDurationMinutesForType,
  formatDuration,
  inferM365Targets,
  MINUTES_PER_DAY,
  MINUTES_PER_HOUR,
  splitDurationMinutes,
} from "@/lib/activity-workspace";
import { syncActivityCreate } from "@/lib/sync-activity";
import { getContactDisplayName } from "@/types/contact";
import { parseAgreedActions, parseMemoryLines } from "@/lib/relationship-memory";
import { ActivityKnowledgeCapturePanel } from "@/components/activities/activity-knowledge-capture-panel";
import { SmartAssistResolutionCard } from "@/components/smartassist/SmartAssistResolutionCard";
import type { SmartAssistResolution } from "@/lib/smartassist/omniOrchestrator";
import type { EventProposal } from "@/lib/smartassist/eventExtract";
import { TaskAssigneeSelect } from "@/components/activities/task-assignee-select";
import { TaskShareWithPicker } from "@/components/activities/task-share-control";
import { RegionalDateInput, RegionalTimeInput } from "@/components/ui/regional-inputs";
import { mergeStandardBioUserOptions } from "@/lib/standard-bio-users";
import type { StandardBioUserRecord } from "@/types/user-access";
import { useEscapeKey } from "@/hooks/use-escape-key";

/**
 * One screen to plan or log any activity.
 *
 * The type is a choice, not a step. The form shows only what that type needs:
 * events ask where and why; tasks ask who and by when; meetings ask when and
 * with whom. SmartAssist can read an event link and propose the details —
 * the person confirms before anything is saved.
 */

type Timing = "planned" | "done";

export type ActivityProjectOption = {
  id: string;
  name: string;
  status?: string;
  linkedCompanyId?: string | null;
  linkedDealId?: string | null;
};

type ActivityCreateWizardProps = {
  open: boolean;
  onClose: () => void;
  onCreated: (created?: import("@/types/activity").Activity) => void;
  companies: Company[];
  pipelines: PipelineRow[];
  projects?: ActivityProjectOption[];
  preset?: Partial<CreateActivityInput>;
  defaultOwner?: AuthUser;
  /** Assignable Standard Bio colleagues — who owns this activity. */
  assignableUsers?: StandardBioUserRecord[];
  /** Today follow-up: person, reason, and the same verb. The full planner stays for everything else. */
  intent?: "call-plan";
  personName?: string;
  companyLabel?: string;
  assignmentNote?: string;
};

const INPUT =
  "mt-1 w-full border border-carbon-blue/12 px-3 py-2 text-sm text-carbon-blue outline-none focus:border-upcycle-orange/40 disabled:bg-carbon-blue/[0.03] disabled:text-carbon-blue/70";
const TEXTAREA =
  "mt-1 w-full resize-none border border-carbon-blue/12 bg-carbon-blue/[0.015] px-3 py-2.5 text-sm leading-relaxed text-carbon-blue outline-none focus:border-upcycle-orange/40";
const LABEL = "text-[13px] font-semibold text-carbon-blue/70";
const SECONDARY_BUTTON =
  "border border-carbon-blue/15 bg-white px-3 py-2 text-left text-xs font-medium text-carbon-blue hover:border-upcycle-orange/40 disabled:opacity-40";

const TITLE_PLACEHOLDER: Record<SmartActivityType, string> = {
  MEETING: "Meeting with…",
  TEAMS_MEETING: "Teams meeting with…",
  PHONE_CALL: "Call about…",
  EMAIL_FOLLOW_UP: "Follow up on…",
  SITE_VISIT: "Visit to…",
  COMMERCIAL_REVIEW: "Review of…",
  TASK: "What needs to be done",
  NOTE: "What to remember",
  TRADESHOW: "Tradeshow or fair name",
  SEMINAR: "Seminar or conference name",
};

function combineDateTime(date: string, time: string): string {
  if (!date) return new Date().toISOString();
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = (time || "09:00").split(":").map(Number);
  if (!year || !month || !day) return new Date().toISOString();
  return new Date(year, month - 1, day, hour || 0, minute || 0, 0, 0).toISOString();
}

function inclusiveDayCount(start: string, end: string): number {
  const [startYear, startMonth, startDay] = start.split("-").map(Number);
  const [endYear, endMonth, endDay] = end.split("-").map(Number);
  if (!startYear || !endYear) return 1;
  const startUtc = Date.UTC(startYear, (startMonth || 1) - 1, startDay || 1);
  const endUtc = Date.UTC(endYear, (endMonth || 1) - 1, endDay || 1);
  return Math.max(1, Math.round((endUtc - startUtc) / 86_400_000) + 1);
}

function addDaysToIsoDate(isoDate: string, daysToAdd: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  if (!year || !month || !day) return isoDate;
  const utc = new Date(
    Date.UTC(year, month - 1, day + Math.trunc(daysToAdd)),
  );
  return utc.toISOString().slice(0, 10);
}

const DURATION_QUICK_PRESETS: { label: string; minutes: number }[] = [
  { label: "30m", minutes: 30 },
  { label: "1h", minutes: MINUTES_PER_HOUR },
  { label: "2h", minutes: 2 * MINUTES_PER_HOUR },
  { label: "4h", minutes: 4 * MINUTES_PER_HOUR },
  { label: "1d", minutes: MINUTES_PER_DAY },
  { label: "2d", minutes: 2 * MINUTES_PER_DAY },
  { label: "3d", minutes: 3 * MINUTES_PER_DAY },
];

function presetCompanyId(preset?: Partial<CreateActivityInput>): string {
  const company = preset?.Company;
  return company && "CompanyID" in company ? company.CompanyID : "";
}

function presetContactId(preset?: Partial<CreateActivityInput>): string {
  const contact = preset?.Contact;
  return contact && "ContactID" in contact ? contact.ContactID : "";
}

function presetContactIds(preset?: Partial<CreateActivityInput>): string[] {
  const primary = presetContactId(preset);
  const extras = (preset?.Stakeholders ?? [])
    .map((person) => person.contactId?.trim())
    .filter((id): id is string => Boolean(id));
  return [...new Set([primary, ...extras].filter(Boolean))];
}

function presetDealId(preset?: Partial<CreateActivityInput>): string {
  const deal = preset?.Deal;
  if (!deal) return "";
  return "DealID" in deal ? deal.DealID : (deal.Title ?? "");
}

function formatProposalDates(proposal: EventProposal): string {
  if (!proposal.startDate) return "Dates not found";
  const fmt = (value: string) =>
    formatDate(new Date(`${value}T00:00:00`));
  if (!proposal.endDate || proposal.endDate === proposal.startDate) return fmt(proposal.startDate);
  return `${fmt(proposal.startDate)} – ${fmt(proposal.endDate)}`;
}

/** One form for every activity. Mounted only while open, so each opening starts clean. */
export function ActivityCreateWizard({ open, ...props }: ActivityCreateWizardProps) {
  if (!open) return null;
  return <ActivityForm {...props} />;
}

function ActivityForm({
  onClose,
  onCreated,
  companies,
  pipelines,
  projects: initialProjects,
  preset,
  defaultOwner,
  assignableUsers = [],
  intent,
  personName,
  companyLabel,
  assignmentNote,
}: Omit<ActivityCreateWizardProps, "open">) {
  useEscapeKey(true, onClose);
  const callPlan = intent === "call-plan";
  const dialogRef = useRef<HTMLDivElement>(null);
  const me = useMemo<SharePointPerson | null>(
    () =>
      defaultOwner
        ? {
            Id: defaultOwner.id,
            Title: defaultOwner.displayName,
            Email: defaultOwner.email,
          }
        : null,
    [defaultOwner],
  );
  const presetDate = preset?.ActivityDate?.slice(0, 10) ?? new Date().toISOString().slice(0, 10);

  const initialType: SmartActivityType =
    toSmartActivityType(preset?.ActivityType) || "MEETING";
  const initialTotalMinutes =
    preset?.DurationMinutes ?? defaultDurationMinutesForType(initialType);
  const initialDurationParts = splitDurationMinutes(initialTotalMinutes);
  const initialEndDate =
    preset?.ActivityEndDate?.slice(0, 10) ||
    addDaysToIsoDate(presetDate, Math.max(0, initialDurationParts.days - 1));

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [activityType, setActivityType] = useState<SmartActivityType>(initialType);
  const [timing, setTiming] = useState<Timing>(
    preset?.ActionStatus === "Completed" ? "done" : "planned",
  );

  const [title, setTitle] = useState(preset?.Subject ?? "");
  const [notes, setNotes] = useState(
    preset?.ActivityDescription?.trim() || preset?.Summary?.trim() || "",
  );
  const presetWhen = preset?.ActivityDate ?? "";
  const [date, setDate] = useState(callPlan ? presetWhen.slice(0, 10) : presetDate);
  const [endDate, setEndDate] = useState(callPlan ? presetWhen.slice(0, 10) : initialEndDate);
  const [time, setTime] = useState(
    callPlan ? presetWhen.slice(11, 16) : presetWhen.slice(11, 16) || "09:00",
  );
  const [durationDays, setDurationDays] = useState(String(initialDurationParts.days));
  const [durationHours, setDurationHours] = useState(String(initialDurationParts.hours));
  const [durationMins, setDurationMins] = useState(String(initialDurationParts.minutes));
  const [durationTouched, setDurationTouched] = useState(
    Boolean(preset?.DurationMinutes || preset?.ActivityEndDate),
  );
  const [priority, setPriority] = useState<ActivityPriority>(preset?.Priority ?? "Normal");

  const totalDurationMinutes = useMemo(
    () =>
      combineDurationMinutes(
        Number(durationDays) || 0,
        Number(durationHours) || 0,
        Number(durationMins) || 0,
      ),
    [durationDays, durationHours, durationMins],
  );

  const applyDurationMinutes = (minutes: number, baseStartDate = date) => {
    const parts = splitDurationMinutes(minutes);
    setDurationDays(String(parts.days));
    setDurationHours(String(parts.hours));
    setDurationMins(String(parts.minutes));
    setEndDate(addDaysToIsoDate(baseStartDate, Math.max(0, parts.days - 1)));
  };

  const handleStartDateChange = (nextDate: string) => {
    setDate(nextDate);
    if (!nextDate) return;
    const daysCount = Math.max(0, Math.floor(Number(durationDays) || 0));
    if (daysCount > 1) {
      setEndDate(addDaysToIsoDate(nextDate, daysCount - 1));
    } else if (!endDate || endDate < nextDate || endDate === date) {
      setEndDate(nextDate);
    } else {
      const spanDays = inclusiveDayCount(nextDate, endDate);
      setDurationDays(String(spanDays));
    }
  };

  const handleEndDateChange = (nextEndDate: string) => {
    if (!nextEndDate) return;
    if (nextEndDate < date) {
      setDate(nextEndDate);
      setEndDate(nextEndDate);
      setDurationTouched(true);
      if ((Number(durationDays) || 0) > 1) {
        const hasSubDay = (Number(durationHours) || 0) > 0 || (Number(durationMins) || 0) > 0;
        setDurationDays(hasSubDay ? "0" : "1");
      }
      return;
    }
    setEndDate(nextEndDate);
    setDurationTouched(true);
    if (nextEndDate > date) {
      const spanDays = inclusiveDayCount(date, nextEndDate);
      setDurationDays(String(spanDays));
    } else if ((Number(durationDays) || 0) > 1) {
      const hasSubDay = (Number(durationHours) || 0) > 0 || (Number(durationMins) || 0) > 0;
      setDurationDays(hasSubDay ? "0" : "1");
    }
  };

  const handleDurationDaysChange = (value: string) => {
    setDurationTouched(true);
    setDurationDays(value);
    const parsedDays = Math.max(0, Math.floor(Number(value) || 0));
    setEndDate(addDaysToIsoDate(date, Math.max(0, parsedDays - 1)));
  };

  const handleDurationHoursChange = (value: string) => {
    setDurationTouched(true);
    setDurationHours(value);
  };

  const handleDurationMinsChange = (value: string) => {
    setDurationTouched(true);
    setDurationMins(value);
  };

  const [companyId, setCompanyId] = useState(() => presetCompanyId(preset));
  const [contactIds, setContactIds] = useState(() => presetContactIds(preset));
  const [dealId, setDealId] = useState(() => presetDealId(preset));
  const [projectId, setProjectId] = useState(() => preset?.ProjectId?.trim() ?? "");
  const [outlookPartialFailure, setOutlookPartialFailure] = useState<{
    activity: import("@/types/activity").Activity;
    message: string;
    reconsentUrl?: string;
    title: string;
    body: string;
  } | null>(null);
  const [retryingOutlook, setRetryingOutlook] = useState(false);
  const [fetchedProjects, setFetchedProjects] = useState<ActivityProjectOption[]>(
    () => initialProjects ?? [],
  );

  useEffect(() => {
    if (initialProjects && initialProjects.length > 0) return;
    let cancelled = false;
    fetch("/api/projects", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { projects?: ActivityProjectOption[] } | null) => {
        if (!cancelled && Array.isArray(payload?.projects)) {
          setFetchedProjects(payload.projects);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [initialProjects]);

  const projectOptions = useMemo(() => {
    const base = initialProjects && initialProjects.length > 0 ? initialProjects : fetchedProjects;
    const presetPid = preset?.ProjectId?.trim();
    if (presetPid && !base.some((p) => p.id === presetPid)) {
      return [
        { id: presetPid, name: preset?.ProjectName?.trim() || presetPid },
        ...base,
      ];
    }
    return base;
  }, [initialProjects, fetchedProjects, preset?.ProjectId, preset?.ProjectName]);

  const selectedProject = projectOptions.find((p) => p.id === projectId);
  const projectName =
    selectedProject?.name?.trim() ||
    (projectId && projectId === preset?.ProjectId?.trim()
      ? preset?.ProjectName?.trim() ?? ""
      : "");

  const [assignee, setAssignee] = useState<SharePointPerson | null>(
    me ?? preset?.ActivityOwner ?? null,
  );
  const [sharedWith, setSharedWith] = useState<SharePointPerson[]>(preset?.SharedWith ?? []);

  const [followUp, setFollowUp] = useState(callPlan ? false : (preset?.ActionRequired ?? false));
  const [nextAction, setNextAction] = useState(callPlan ? "" : (preset?.NextAction ?? ""));
  const [dueDate, setDueDate] = useState(preset?.NextActionDate ?? "");

  // Logged interactions: what we learned.
  const [summary, setSummary] = useState(preset?.Summary ?? "");
  const [keyDecisionsText, setKeyDecisionsText] = useState(preset?.KeyDecisions?.join("\n") ?? "");
  const [agreedActionsText, setAgreedActionsText] = useState(
    () =>
      preset?.AgreedActions?.map((a) => (a.dueDate ? `${a.text} | ${a.dueDate}` : a.text)).join("\n") ??
      "",
  );
  const [risksText, setRisksText] = useState(preset?.Risks?.join("\n") ?? "");
  const [assessment, setAssessment] = useState<SmartAssistAssessment | null>(
    preset?.SmartAssistAssessment ?? null,
  );

  // Events: where it is and what SmartAssist read.
  const [eventSource, setEventSource] = useState("");
  const [eventProposal, setEventProposal] = useState<EventProposal | null>(null);
  const [eventReading, setEventReading] = useState(false);
  const [eventError, setEventError] = useState("");
  const [eventLocation, setEventLocation] = useState("");
  const [eventWebsite, setEventWebsite] = useState("");
  const [eventOrganizer, setEventOrganizer] = useState("");
  const [eventThemes, setEventThemes] = useState<string[]>([]);
  const [eventFromAssist, setEventFromAssist] = useState(false);

  // Context and suppliers for unlinked work.
  const [resolution, setResolution] = useState<SmartAssistResolution | null>(null);
  const [resolving, setResolving] = useState(false);

  // FS-023: Interactive multi-slot meeting proposal (FindTime)
  const [meetingMode, setMeetingMode] = useState<"fixed" | "propose_slots">("fixed");
  const [proposedSlots, setProposedSlots] = useState<MeetingSlotOption[]>([]);
  const [slotSource, setSlotSource] = useState<"graph" | "fallback" | null>(null);
  const [findingSlots, setFindingSlots] = useState(false);
  const [holdOnCalendar, setHoldOnCalendar] = useState(true);
  const [sendCalendarInvite, setSendCalendarInvite] = useState(true);

  const isEvent = isAllDayActivityType(activityType);
  const isTask = activityType === "TASK";
  const isMeeting = activityType === "MEETING" || activityType === "TEAMS_MEETING";
  const isProposingSlots = isMeeting && timing === "planned" && meetingMode === "propose_slots";
  const displayType = SMART_ACTIVITY_DISPLAY[activityType];
  const contextLocked = Boolean(presetDealId(preset) || preset?.ProjectId?.trim());

  const assigneeOptions = useMemo(
    () => mergeStandardBioUserOptions(assignableUsers, me ? [me] : []),
    [assignableUsers, me],
  );

  const selectedCompany = companies.find((c) => c.CompanyID === companyId);
  const contacts = selectedCompany?.contacts ?? [];
  const selectedDeal = pipelines.find((p) => p.id === dealId);
  const contactPool = companies.flatMap((company) => company.contacts);
  const selectedContacts = contactIds
    .map((id) => contactPool.find((contact) => contact.ContactID === id))
    .filter((contact): contact is NonNullable<typeof contact> => Boolean(contact));
  const addableContacts = (contacts.length ? contacts : contactPool).filter(
    (contact) => !contactIds.includes(contact.ContactID),
  );

  const handleDealChange = (id: string) => {
    setDealId(id);
    const company = companies.find((c) => c.pipelineIds.includes(id));
    if (company) setCompanyId(company.CompanyID);
  };

  const handleProjectChange = (id: string) => {
    setProjectId(id);
    if (!id) return;
    const proj = projectOptions.find((p) => p.id === id);
    if (proj?.linkedCompanyId && !companyId) {
      setCompanyId(proj.linkedCompanyId);
    }
    if (proj?.linkedDealId && !dealId) {
      setDealId(proj.linkedDealId);
    }
  };

  const handleAddContact = (id: string) => {
    if (!id || contactIds.includes(id)) return;
    setContactIds((prev) => [...prev, id]);
    if (companyId) return;
    for (const company of companies) {
      if (company.contacts.some((contact) => contact.ContactID === id)) {
        setCompanyId(company.CompanyID);
        break;
      }
    }
  };

  const handleRemoveContact = (id: string) => {
    setContactIds((prev) => prev.filter((contactId) => contactId !== id));
  };

  const handleCompanyChange = (id: string) => {
    setCompanyId(id);
    if (!id) return;
    const allowed = new Set(
      companies.find((company) => company.CompanyID === id)?.contacts.map((contact) => contact.ContactID) ??
        [],
    );
    setContactIds((prev) => prev.filter((contactId) => allowed.has(contactId)));
  };

  const readEventSource = () => {
    const source = eventSource.trim();
    if (!source) return;
    const looksLikeUrl = /^(https?:\/\/)?[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(source) && !/\s/.test(source);
    setEventReading(true);
    setEventError("");
    void fetch("/api/smartassist/extract-event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(looksLikeUrl ? { url: source } : { text: source }),
    })
      .then(async (response) => {
        const payload = (await response.json()) as { proposal?: EventProposal; error?: string };
        if (!response.ok || !payload.proposal) throw new Error(payload.error ?? "EXTRACTION_FAILED");
        setEventProposal(payload.proposal);
      })
      .catch((reason: Error) => {
        setEventError(
          reason.message === "NOTHING_FOUND"
            ? "No event name or dates found there. Paste the invitation text, or fill in the details below."
            : "SmartAssist could not read that right now. You can fill in the details below.",
        );
      })
      .finally(() => setEventReading(false));
  };

  const applyEventProposal = (proposal: EventProposal) => {
    if (proposal.title) setTitle(proposal.title);
    if (proposal.startDate) {
      const nextEnd = proposal.endDate ?? proposal.startDate;
      setDate(proposal.startDate);
      setEndDate(nextEnd);
      setDurationDays(String(inclusiveDayCount(proposal.startDate, nextEnd)));
      setDurationHours("0");
      setDurationMins("0");
      setDurationTouched(true);
    }
    setEventLocation(proposal.location ?? "");
    setEventWebsite(proposal.website ?? "");
    setEventOrganizer(proposal.organizer ?? "");
    setEventThemes(proposal.themes);
    setNotes((current) => current.trim() || proposal.summary);
    setEventFromAssist(true);
    setEventProposal(null);
  };

  const askSmartAssist = () => {
    const taskDescription = [title, notes].filter((part) => part.trim()).join("\n");
    if (!taskDescription) return;
    setResolving(true);
    void fetch("/api/smartassist/omni-resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskDescription, dateLimit: date || undefined }),
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("resolve failed");
        const payload = (await response.json()) as { resolution?: SmartAssistResolution };
        if (!payload.resolution) throw new Error("empty resolution");
        setResolution(payload.resolution);
      })
      .catch(() => undefined)
      .finally(() => setResolving(false));
  };

  const findMutualTimes = () => {
    setFindingSlots(true);
    setError("");
    const colleagueNames = [
      assignee?.Title,
      ...sharedWith.map((p) => p.Title),
    ].filter((v): v is string => Boolean(v?.trim()));
    const contactEmails = selectedContacts
      .map((c) => c.Email?.trim())
      .filter((v): v is string => Boolean(v && v.includes("@")));

    void fetch("/api/m365/meeting-slots/suggest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        durationMinutes: totalDurationMinutes || 45,
        colleagueNamesOrEmails: colleagueNames,
        attendeeEmails: contactEmails,
        maxCandidates: 3,
      }),
    })
      .then(async (res) => {
        const data = (await res.json().catch(() => null)) as {
          slots?: MeetingSlotOption[];
          source?: "graph" | "fallback";
          error?: string;
        } | null;
        if (!res.ok || !data?.slots) {
          throw new Error(data?.error || "Could not check mutual availability.");
        }
        setProposedSlots(data.slots);
        setSlotSource(data.source ?? "fallback");
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Could not check mutual availability.");
      })
      .finally(() => setFindingSlots(false));
  };

  const addCurrentDateTimeAsSlot = () => {
    const startIso = combineDateTime(date, time);
    const startMs = new Date(startIso).getTime();
    const durMin = Math.max(15, totalDurationMinutes || 45);
    const endIso = new Date(startMs + durMin * 60_000).toISOString();
    setProposedSlots((prev) => [
      ...prev,
      {
        id: `slot-${Date.now().toString(36)}`,
        startIso,
        endIso,
      },
    ]);
  };

  const removeProposedSlot = (slotId: string) => {
    setProposedSlots((prev) => prev.filter((s) => s.id !== slotId));
  };

  const canSave =
    Boolean(title.trim()) &&
    (isProposingSlots ? proposedSlots.length > 0 : Boolean(date)) &&
    (!callPlan || Boolean(time)) &&
    (callPlan || isTask || isProposingSlots || Boolean(endDate && endDate >= date)) &&
    (!isTask || Boolean(assignee)) &&
    (!followUp || Boolean(nextAction.trim())) &&
    (timing === "planned" || isEvent || Boolean(notes.trim())) &&
    (!callPlan || contactIds.length > 0);

  const handleSubmit = async () => {
    if (!canSave) return;
    setSaving(true);
    setError("");
    try {
      const activityDate = isEvent
        ? combineDateTime(date, "00:00")
        : isTask
          ? combineDateTime(date, "09:00")
          : combineDateTime(date, time);
      const effectiveDurationMinutes = isEvent
        ? totalDurationMinutes > 0
          ? totalDurationMinutes
          : inclusiveDayCount(date, endDate || date) * MINUTES_PER_DAY
        : isTask
          ? undefined
          : totalDurationMinutes > 0
            ? totalDurationMinutes
            : undefined;
      const resolvedEndDate = endDate && endDate >= date ? endDate : date;
      const isWholeDaysOnly =
        (Number(durationDays) || 0) >= 1 &&
        (Number(durationHours) || 0) === 0 &&
        (Number(durationMins) || 0) === 0;
      const activityEndDate = isTask
        ? undefined
        : isEvent
          ? combineDateTime(resolvedEndDate, "23:59")
          : resolvedEndDate > date || isWholeDaysOnly
            ? combineDateTime(resolvedEndDate, "17:00")
            : effectiveDurationMinutes
              ? new Date(
                  new Date(activityDate).getTime() + effectiveDurationMinutes * 60_000,
                ).toISOString()
              : undefined;
      const owner = assignee ?? me;
      const eventDetails = isEvent
        ? {
            location: eventLocation.trim() || null,
            website: eventWebsite.trim() || null,
            organizer: eventOrganizer.trim() || null,
            objective: notes.trim() || null,
            themes: eventThemes,
          }
        : null;
      const eventLines = eventDetails
        ? [
            eventDetails.location ? `Where: ${eventDetails.location}` : null,
            eventDetails.organizer ? `Organiser: ${eventDetails.organizer}` : null,
            eventDetails.website ? `Event page: ${eventDetails.website}` : null,
            eventDetails.themes.length ? `Themes: ${eventDetails.themes.join(", ")}` : null,
          ].filter((line): line is string => Boolean(line))
        : [];
      const description = [
        notes.trim() || (timing === "planned" ? `Planned ${displayType.toLowerCase()}.` : ""),
        ...eventLines,
      ]
        .filter(Boolean)
        .join("\n");

      const baseInput: CreateActivityInput = {
        ActivityType: displayType,
        ActivityDate: activityDate,
        ActivityEndDate: activityEndDate,
        Subject: title.trim(),
        Summary: summary.trim() || title.trim(),
        ActivityDescription: description,
        KeyDecisions: parseMemoryLines(keyDecisionsText),
        AgreedActions: parseAgreedActions(agreedActionsText),
        Risks: parseMemoryLines(risksText),
        Company: companyId ? { CompanyID: companyId } : null,
        Contact: contactIds[0] ? { ContactID: contactIds[0] } : null,
        Deal: dealId ? { DealID: dealId } : null,
        ProjectId: projectId || null,
        ProjectName: projectId ? projectName || null : null,
        LinkedDeals: dealId ? [{ Id: 0, Title: dealId }] : [],
        LinkedContacts: selectedContacts.map((contact) => ({
          Id: contact.id,
          Title: contact.Title?.trim() || getContactDisplayName(contact),
        })),
        LinkedContactIds: selectedContacts.map((contact) => contact.ContactID),
        ExplicitCompanyIds: companyId ? [companyId] : undefined,
        Stakeholders: selectedContacts.map((contact) => ({
          name: contact.Title?.trim() || getContactDisplayName(contact),
          role: contact.JobTitle?.trim() || contact.Role?.trim() || "Meeting attendee",
          contactId: contact.ContactID,
        })),
        ActivityOwner: owner,
        SharedWith:
          isTask || isMeeting
            ? sharedWith.filter((person) => person.Id !== owner?.Id)
            : undefined,
        DurationMinutes: effectiveDurationMinutes,
        Priority: priority,
        M365Targets: inferM365Targets(displayType),
        ActionRequired: isTask ? true : followUp,
        NextAction: isTask ? title.trim() : followUp ? nextAction.trim() : "",
        NextActionDate: isTask ? date : followUp ? dueDate : "",
        ActionStatus: timing === "done" ? "Completed" : isTask ? "Open" : "Planned",
        ActionOutcome: "",
        SmartAssistAssessment: assessment ?? undefined,
        EventDetails: eventDetails,
        IsAiProposed: isEvent && eventFromAssist,
        // Keeps the activity traceable to the mail it came from.
        OutlookMessageId: preset?.OutlookMessageId,
        OutlookConversationId: preset?.OutlookConversationId,
      };

      if (isProposingSlots) {
        const primaryContact = selectedContacts[0];
        const attendeeEmails = selectedContacts
          .map((c) => c.Email?.trim())
          .filter((e): e is string => Boolean(e && e.includes("@")));
        const colleagueEmails = assignableUsers
          .filter((u) => sharedWith.some((s) => s.Title === u.displayName))
          .map((u) => u.email?.trim())
          .filter((e): e is string => Boolean(e && e.includes("@")));

        const res = await fetch("/api/m365/meeting-slots/propose", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            activityInput: baseInput,
            slots: proposedSlots,
            holdOnCalendar,
            toEmail: primaryContact?.Email?.trim() || attendeeEmails[0] || "",
            recipientName:
              primaryContact?.Title?.trim() ||
              (primaryContact ? getContactDisplayName(primaryContact) : undefined),
            organizerName: owner?.Title || defaultOwner?.displayName || "Standard Bio",
            organizerEmail: defaultOwner?.email || undefined,
            attendeeEmails,
            internalColleagueEmails: colleagueEmails,
          }),
        });
        const payload = (await res.json().catch(() => null)) as {
          openUrl?: string;
          error?: string;
        } | null;
        if (!res.ok) {
          throw new Error(payload?.error || "Could not prepare the slot proposal.");
        }
        if (payload?.openUrl) {
          window.open(payload.openUrl, "_blank", "noopener,noreferrer");
        }
        onCreated();
        onClose();
        return;
      }

      const created = await syncActivityCreate(baseInput);

      let finalActivity = created;
      if (isMeeting && timing === "planned" && sendCalendarInvite && created?.ActivityID) {
        try {
          const scheduleRes = await fetch(
            `/api/activities/${encodeURIComponent(created.ActivityID)}/schedule-teams`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                title: title.trim(),
                body: description,
                isOnlineMeeting: activityType === "TEAMS_MEETING",
              }),
            },
          );
          const schedulePayload = (await scheduleRes.json().catch(() => null)) as {
            ok?: boolean;
            activity?: import("@/types/activity").Activity;
            error?: string;
            reconsentUrl?: string;
          } | null;
          if (schedulePayload?.activity) {
            finalActivity = schedulePayload.activity;
          }
          if (!scheduleRes.ok || !schedulePayload?.ok) {
            setOutlookPartialFailure({
              activity: finalActivity,
              message:
                schedulePayload?.error ||
                "Microsoft 365 did not create the Outlook calendar invite.",
              reconsentUrl: schedulePayload?.reconsentUrl,
              title: title.trim(),
              body: description,
            });
            return;
          }
        } catch (scheduleError) {
          setOutlookPartialFailure({
            activity: finalActivity,
            message:
              scheduleError instanceof Error
                ? scheduleError.message
                : "Network error while creating the Outlook calendar invite.",
            title: title.trim(),
            body: description,
          });
          return;
        }
      }

      onCreated(finalActivity);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the activity.");
    } finally {
      setSaving(false);
    }
  };

  const showSmartAssistContext =
    timing === "planned" && !isEvent && !companyId && Boolean(title.trim() || notes.trim());

  useEffect(() => {
    const root = dialogRef.current;
    if (!root) return;
    const previously = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusable = () =>
      Array.from(
        root.querySelectorAll<HTMLElement>("button, [href], input, select, textarea"),
      ).filter((el) => !el.hasAttribute("disabled"));
    focusable()[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const nodes = focusable();
      if (nodes.length === 0) return;
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previously?.focus();
    };
  }, []);

  const personLabel =
    selectedContacts[0]
      ? selectedContacts[0].Title?.trim() || getContactDisplayName(selectedContacts[0])
      : personName?.trim() || "";
  const companyTitle = selectedCompany?.Title || companyLabel || "";
  const callPhone =
    selectedContacts[0]?.Mobile?.trim() || selectedContacts[0]?.Phone?.trim() || "";

  if (callPlan) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-carbon-blue/40 p-4 backdrop-blur-[2px]">
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="call-plan-title"
          className="w-full max-w-md border border-carbon-blue/15 bg-white"
        >
          <header className="flex items-center justify-between border-b border-carbon-blue/10 px-5 py-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/80">
                Today
              </p>
              <h2 id="call-plan-title" className="mt-1 text-sm font-semibold text-carbon-blue">
                Schedule follow-up call
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="border border-carbon-blue/10 p-1.5 text-carbon-blue/50 hover:text-carbon-blue"
            >
              <X className="size-4" />
            </button>
          </header>
          <div className="grid gap-4 px-5 py-4">
            <div>
              <p className={LABEL}>Person</p>
              {personLabel ? (
                <p className="mt-1 text-sm font-semibold text-carbon-blue">{personLabel}</p>
              ) : (
                <select
                  value={contactIds[0] ?? ""}
                  onChange={(event) => setContactIds(event.target.value ? [event.target.value] : [])}
                  className={INPUT}
                >
                  <option value="">Choose a person</option>
                  {(contacts.length ? contacts : contactPool).map((contact) => (
                    <option key={contact.ContactID} value={contact.ContactID}>
                      {contact.Title?.trim() || getContactDisplayName(contact)}
                    </option>
                  ))}
                </select>
              )}
              {companyTitle ? (
                <div className="mt-3">
                  <p className={LABEL}>Company</p>
                  <p className="mt-1 text-sm text-carbon-blue">{companyTitle}</p>
                </div>
              ) : null}
              {personLabel || contactIds[0] ? (
                <div className="mt-3">
                  <p className={LABEL}>Phone</p>
                  <p className="mt-1 text-sm text-carbon-blue">
                    {callPhone || "No phone on the record"}
                  </p>
                </div>
              ) : null}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className={LABEL}>Day</span>
                <RegionalDateInput
                  value={date}
                  onValueChange={(next) => {
                    setDate(next);
                    setEndDate(next);
                  }}
                  className={INPUT}
                />
              </label>
              <label className="block">
                <span className={LABEL}>Time</span>
                <RegionalTimeInput value={time} onValueChange={setTime} className={INPUT} />
              </label>
            </div>
            {!date || !time ? (
              <p className="text-[13px] text-carbon-blue">Add a day and a time.</p>
            ) : null}
            <label className="block">
              <span className={LABEL}>Notes</span>
              <textarea
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                rows={4}
                className={TEXTAREA}
              />
            </label>
            {assignmentNote ? (
              <p className="text-[13px] text-carbon-blue/70">{assignmentNote}</p>
            ) : null}
            {contactIds.length === 0 ? (
              <p className="text-[13px] text-carbon-blue">
                Choose the person before scheduling the call.
              </p>
            ) : null}
            {error ? <p className="text-[13px] text-thermal-red">{error}</p> : null}
          </div>
          <footer className="flex items-center justify-end gap-2 border-t border-carbon-blue/10 px-5 py-3">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 text-[13px] font-semibold text-carbon-blue/70"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!canSave || saving}
              onClick={() => void handleSubmit()}
              className="rounded-md bg-upcycle-orange px-3 py-2 text-[13px] font-semibold text-primary-foreground active:scale-[0.98] disabled:opacity-40"
            >
              {saving ? "Scheduling…" : "Schedule follow-up call"}
            </button>
          </footer>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-carbon-blue/40 p-4 backdrop-blur-[2px]">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="activity-plan-title"
        className="flex max-h-[92vh] w-full max-w-2xl flex-col border border-carbon-blue/15 bg-white shadow-2xl"
      >
        <header className="flex items-center justify-between border-b border-carbon-blue/10 px-5 py-3">
          <h2 id="activity-plan-title" className="text-sm font-semibold text-carbon-blue">
            {timing === "done" ? "Log an activity" : "Plan an activity"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="border border-carbon-blue/10 p-1.5 text-carbon-blue/50 transition-colors hover:text-carbon-blue"
          >
            <X className="size-4" />
          </button>
        </header>

        <div className="grid flex-1 gap-4 overflow-y-auto px-5 py-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
            <label className="block">
              <span className={LABEL}>Type</span>
              <select
                value={activityType}
                onChange={(e) => {
                  const next = e.target.value as SmartActivityType;
                  setActivityType(next);
                  if (!durationTouched) {
                    applyDurationMinutes(defaultDurationMinutesForType(next), date);
                  } else if (isAllDayActivityType(next)) {
                    setEndDate((current) => (current && current >= date ? current : date));
                  }
                }}
                className={INPUT}
              >
                {ACTIVITY_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.type} value={opt.type}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            {isEvent ? null : (
              <div className="block">
                <span className={LABEL}>When</span>
                <div className="mt-1 inline-flex border border-carbon-blue/12">
                  {(["planned", "done"] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setTiming(value)}
                      aria-pressed={timing === value}
                      className={`px-3 py-2 text-xs font-medium ${
                        timing === value
                          ? "bg-carbon-blue text-white"
                          : "text-carbon-blue/60 hover:bg-carbon-blue/[0.04]"
                      }`}
                    >
                      {value === "planned" ? "Upcoming" : "Already happened"}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {isEvent ? (
            <div className="grid gap-2 border border-carbon-blue/10 bg-carbon-blue/[0.015] p-3">
              <label className="block">
                <span className={LABEL}>Event link or invitation</span>
                <textarea
                  value={eventSource}
                  onChange={(e) => setEventSource(e.target.value)}
                  rows={2}
                  placeholder="Paste the event web address or the invitation text — SmartAssist fills in the name, dates and place"
                  className={TEXTAREA}
                />
              </label>
              {eventProposal ? (
                <div className="border border-carbon-blue/12 bg-white">
                  <div className="border-b border-carbon-blue/8 px-3 py-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-upcycle-orange">
                      SmartAssist found this event
                    </p>
                    <p className="mt-1 text-sm font-semibold text-carbon-blue">
                      {eventProposal.title || "Name not found"}
                    </p>
                    <p className="text-xs text-carbon-blue/70">
                      {formatProposalDates(eventProposal)}
                      {eventProposal.location ? ` · ${eventProposal.location}` : ""}
                    </p>
                    {eventProposal.organizer ? (
                      <p className="text-xs text-carbon-blue/50">Organised by {eventProposal.organizer}</p>
                    ) : null}
                  </div>
                  {eventProposal.summary || eventProposal.themes.length ? (
                    <div className="grid gap-1 px-3 py-2 text-xs text-carbon-blue/80">
                      {eventProposal.summary ? <p>{eventProposal.summary}</p> : null}
                      {eventProposal.themes.length ? (
                        <p className="text-carbon-blue/55">{eventProposal.themes.join(" · ")}</p>
                      ) : null}
                    </div>
                  ) : null}
                  <div className="flex items-center justify-between gap-2 border-t border-carbon-blue/8 px-3 py-2">
                    <button
                      type="button"
                      onClick={() => setEventProposal(null)}
                      className="text-xs text-carbon-blue/50 hover:text-carbon-blue"
                    >
                      Not this
                    </button>
                    <button
                      type="button"
                      onClick={() => applyEventProposal(eventProposal)}
                      className="border border-upcycle-orange/30 bg-upcycle-orange px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      Use these details
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={eventReading || !eventSource.trim()}
                  onClick={readEventSource}
                  className="justify-self-start border border-upcycle-orange/30 bg-upcycle-orange/10 px-3 py-1.5 text-xs font-semibold text-upcycle-orange disabled:opacity-40"
                >
                  {eventReading ? "Reading…" : "Let SmartAssist read it"}
                </button>
              )}
              {eventError ? <p className="text-[12px] text-orange-800">{eventError}</p> : null}
            </div>
          ) : null}

          <label className="block">
            <span className={LABEL}>{isEvent ? "Event name" : "Title"}</span>
            {eventFromAssist ? (
              <span className="ml-2 text-[11px] font-semibold text-upcycle-orange">
                Proposed by SmartAssist — check and adjust
              </span>
            ) : null}
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              autoFocus={!isEvent}
              placeholder={TITLE_PLACEHOLDER[activityType]}
              className={`${INPUT} font-medium`}
            />
          </label>

          {isEvent ? (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block">
                  <span className={LABEL}>From date</span>
                  <RegionalDateInput
                    value={date}
                    onValueChange={handleStartDateChange}
                    className={INPUT}
                  />
                </label>
                <label className="block">
                  <span className={LABEL}>To date</span>
                  <RegionalDateInput
                    value={endDate}
                    min={timing === "done" ? undefined : date}
                    onValueChange={handleEndDateChange}
                    className={INPUT}
                  />
                </label>
                <label className="block">
                  <span className={LABEL}>Days</span>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={durationDays || String(inclusiveDayCount(date, endDate || date))}
                    onChange={(e) => handleDurationDaysChange(e.target.value)}
                    className={INPUT}
                  />
                </label>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block">
                  <span className={LABEL}>Where</span>
                  <input
                    type="text"
                    value={eventLocation}
                    onChange={(e) => setEventLocation(e.target.value)}
                    placeholder="City, Country"
                    className={INPUT}
                  />
                </label>
                <label className="block">
                  <span className={LABEL}>Organiser</span>
                  <input
                    type="text"
                    value={eventOrganizer}
                    onChange={(e) => setEventOrganizer(e.target.value)}
                    placeholder="Who runs it"
                    className={INPUT}
                  />
                </label>
                <label className="block">
                  <span className={LABEL}>Event page</span>
                  <input
                    type="url"
                    value={eventWebsite}
                    onChange={(e) => setEventWebsite(e.target.value)}
                    placeholder="https://"
                    className={INPUT}
                  />
                </label>
              </div>
              <label className="block">
                <span className={LABEL}>Why we go</span>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={3}
                  placeholder="Who we want to meet, what we want to learn, what we want to show"
                  className={TEXTAREA}
                />
              </label>
              {eventThemes.length ? (
                <p className="-mt-2 text-[12px] text-carbon-blue/55">Themes · {eventThemes.join(" · ")}</p>
              ) : null}
            </>
          ) : (
            <>
              {isMeeting && timing === "planned" ? (
                <div className="space-y-2 border border-carbon-blue/10 bg-carbon-blue/[0.015] px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className={LABEL}>Scheduling mode</span>
                    <div className="inline-flex border border-carbon-blue/12 bg-white">
                      {(
                        [
                          { id: "fixed", label: "Fixed time" },
                          { id: "propose_slots", label: "Propose times to client (FindTime)" },
                        ] as const
                      ).map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => {
                            setMeetingMode(mode.id);
                            if (mode.id === "propose_slots" && proposedSlots.length === 0) {
                              findMutualTimes();
                            }
                          }}
                          className={`px-3 py-1.5 text-xs font-medium ${
                            meetingMode === mode.id
                              ? "bg-carbon-blue text-white"
                              : "text-carbon-blue/65 hover:bg-carbon-blue/[0.04]"
                          }`}
                        >
                          {mode.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {meetingMode === "fixed" ? (
                    <div className="space-y-1">
                      <label className="flex cursor-pointer items-center gap-2 text-xs text-carbon-blue/80">
                        <input
                          type="checkbox"
                          checked={sendCalendarInvite}
                          onChange={(e) => setSendCalendarInvite(e.target.checked)}
                          className="size-3.5 accent-upcycle-orange"
                        />
                        Also create Outlook / Teams calendar invite for attendees
                      </label>
                      {sendCalendarInvite &&
                      selectedContacts.some((c) => !c.Email?.trim()) ? (
                        <p className="pl-5 text-[11px] text-amber-800">
                          {selectedContacts.filter((c) => !c.Email?.trim()).length} selected
                          contact(s) have no email address and will not receive an Outlook invite.
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {timing === "done" && !isTask ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={LABEL}>Quick date:</span>
                  {(
                    [
                      { label: "Yesterday", offset: -1 },
                      { label: "2 days ago", offset: -2 },
                      { label: "3 days ago", offset: -3 },
                      { label: "1 week ago", offset: -7 },
                      { label: "Today", offset: 0 },
                    ] as const
                  ).map((item) => {
                    const todayIso = new Date().toISOString().slice(0, 10);
                    const targetIso = addDaysToIsoDate(todayIso, item.offset);
                    const active = date === targetIso && endDate === targetIso;
                    return (
                      <button
                        key={item.label}
                        type="button"
                        onClick={() => {
                          const daysCount = Math.max(1, Math.floor(Number(durationDays) || 1));
                          setDate(targetIso);
                          setEndDate(
                            daysCount > 1
                              ? addDaysToIsoDate(targetIso, daysCount - 1)
                              : targetIso,
                          );
                        }}
                        className={`border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                          active
                            ? "border-carbon-blue bg-carbon-blue text-white"
                            : "border-carbon-blue/15 bg-white text-carbon-blue/75 hover:border-upcycle-orange/40 hover:text-carbon-blue"
                        }`}
                      >
                        {item.label}
                      </button>
                    );
                  })}
                </div>
              ) : null}

              <div
                className={`grid gap-3 ${
                  isTask
                    ? "sm:grid-cols-2"
                    : isProposingSlots
                      ? "sm:grid-cols-3"
                      : "sm:grid-cols-4"
                }`}
              >
                <label className="block">
                  <span className={LABEL}>
                    {isTask
                      ? "Due"
                      : isProposingSlots
                        ? "Add custom slot date"
                        : "From date"}
                  </span>
                  <RegionalDateInput
                    value={date}
                    onValueChange={isTask || isProposingSlots ? setDate : handleStartDateChange}
                    className={INPUT}
                  />
                </label>
                {isTask ? null : (
                  <>
                    {isProposingSlots ? null : (
                      <label className="block">
                        <span className={LABEL}>To date</span>
                        <RegionalDateInput
                          value={endDate}
                          min={timing === "done" ? undefined : date}
                          onValueChange={handleEndDateChange}
                          className={INPUT}
                        />
                      </label>
                    )}
                    <label className="block">
                      <span className={LABEL}>
                        {isProposingSlots ? "Custom slot time" : "Start time"}
                      </span>
                      <RegionalTimeInput value={time} onValueChange={setTime} className={INPUT} />
                    </label>
                  </>
                )}
                <label className="block">
                  <span className={LABEL}>Priority</span>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as ActivityPriority)}
                    className={INPUT}
                  >
                    {ACTIVITY_PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {isTask ? null : (
                <div className="grid gap-2.5 border border-carbon-blue/10 bg-carbon-blue/[0.015] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className={LABEL}>Duration</span>
                      {totalDurationMinutes > 0 ? (
                        <span className="border border-upcycle-orange/30 bg-upcycle-orange/10 px-2 py-0.5 text-[11px] font-semibold text-upcycle-orange">
                          {formatDuration(totalDurationMinutes)}
                          {endDate && endDate > date
                            ? ` · ${formatDate(new Date(`${date}T00:00:00`))} – ${formatDate(new Date(`${endDate}T00:00:00`))}`
                            : ""}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      {DURATION_QUICK_PRESETS.map((presetItem) => {
                        const active = totalDurationMinutes === presetItem.minutes;
                        return (
                          <button
                            key={presetItem.label}
                            type="button"
                            onClick={() => {
                              setDurationTouched(true);
                              applyDurationMinutes(presetItem.minutes, date);
                            }}
                            className={`border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                              active
                                ? "border-carbon-blue bg-carbon-blue text-white"
                                : "border-carbon-blue/15 bg-white text-carbon-blue/75 hover:border-upcycle-orange/40 hover:text-carbon-blue"
                            }`}
                          >
                            {presetItem.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <label className="block">
                      <span className={LABEL}>Days</span>
                      <input
                        type="number"
                        min={0}
                        max={365}
                        step={1}
                        value={durationDays}
                        onChange={(e) => handleDurationDaysChange(e.target.value)}
                        placeholder="0"
                        className={INPUT}
                      />
                    </label>
                    <label className="block">
                      <span className={LABEL}>Hours</span>
                      <input
                        type="number"
                        min={0}
                        max={23}
                        step={1}
                        value={durationHours}
                        onChange={(e) => handleDurationHoursChange(e.target.value)}
                        placeholder="0"
                        className={INPUT}
                      />
                    </label>
                    <label className="block">
                      <span className={LABEL}>Minutes</span>
                      <input
                        type="number"
                        min={0}
                        max={59}
                        step={5}
                        value={durationMins}
                        onChange={(e) => handleDurationMinsChange(e.target.value)}
                        placeholder="0"
                        className={INPUT}
                      />
                    </label>
                  </div>
                </div>
              )}

              {isProposingSlots ? (
                <div className="grid gap-3 border border-carbon-blue/12 bg-carbon-blue/[0.015] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-carbon-blue">
                        Proposed meeting options ({proposedSlots.length})
                      </p>
                      <p className="text-[11px] text-carbon-blue/60">
                        {slotSource === "graph"
                          ? "M365 Free/Busy verified across your calendar and selected colleagues"
                          : "Suggested business hours — client picks 1 slot to auto-book Teams"}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={addCurrentDateTimeAsSlot}
                        className="border border-carbon-blue/15 bg-white px-2.5 py-1 text-xs font-medium text-carbon-blue hover:border-upcycle-orange/40"
                      >
                        + Add date/time above
                      </button>
                      <button
                        type="button"
                        disabled={findingSlots}
                        onClick={findMutualTimes}
                        className="border border-upcycle-orange/30 bg-upcycle-orange/10 px-2.5 py-1 text-xs font-semibold text-upcycle-orange disabled:opacity-40"
                      >
                        {findingSlots ? "Checking M365…" : "Find mutual times"}
                      </button>
                    </div>
                  </div>

                  {proposedSlots.length > 0 ? (
                    <div className="grid gap-1.5">
                      {proposedSlots.map((slot, idx) => {
                        const start = new Date(slot.startIso);
                        const end = new Date(slot.endIso);
                        const label = !Number.isNaN(start.getTime())
                          ? `${start.toLocaleDateString("en-GB", {
                              weekday: "short",
                              day: "numeric",
                              month: "short",
                            })} · ${start.toLocaleTimeString("en-GB", {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}–${end.toLocaleTimeString("en-GB", {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}`
                          : slot.startIso;
                        return (
                          <div
                            key={slot.id}
                            className="flex items-center justify-between border border-carbon-blue/12 bg-white px-3 py-1.5 text-xs text-carbon-blue"
                          >
                            <span>
                              <strong className="font-semibold">Option {idx + 1}:</strong> {label}
                            </span>
                            <button
                              type="button"
                              onClick={() => removeProposedSlot(slot.id)}
                              className="text-carbon-blue/45 hover:text-red-600"
                              aria-label={`Remove option ${idx + 1}`}
                            >
                              <X className="size-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-carbon-blue/60">
                      Click “Find mutual times” or “+ Add date/time above” to add at least one slot.
                    </p>
                  )}

                  <label className="flex cursor-pointer items-center gap-2 pt-1 text-xs text-carbon-blue">
                    <input
                      type="checkbox"
                      checked={holdOnCalendar}
                      onChange={(e) => setHoldOnCalendar(e.target.checked)}
                      className="size-3.5 accent-upcycle-orange"
                    />
                    Hold proposed slots tentatively on my Outlook calendar until client picks one
                  </label>
                </div>
              ) : null}

              <div className={`grid gap-3 ${isTask || isMeeting ? "sm:grid-cols-2" : ""}`}>
                <TaskAssigneeSelect
                  value={assignee}
                  onChange={setAssignee}
                  options={assigneeOptions}
                  required={isTask}
                  disabled={saving}
                  label={isMeeting ? "Organiser" : "Assign to"}
                />
                {isTask || isMeeting ? (
                  <TaskShareWithPicker
                    value={sharedWith}
                    onChange={setSharedWith}
                    options={assigneeOptions}
                    excludeIds={assignee ? [assignee.Id] : []}
                    disabled={saving}
                  />
                ) : null}
              </div>

              <fieldset className="grid gap-3">
                <legend className={LABEL}>
                  About
                  {contextLocked ? (
                    <span className="ml-2 normal-case tracking-normal text-upcycle-orange">
                      {projectId
                        ? `Project · ${projectName || projectId}`
                        : `Opportunity · ${selectedDeal?.assetName || dealId}`}
                    </span>
                  ) : null}
                </legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block">
                    <span className={LABEL}>Company</span>
                    <select
                      value={companyId}
                      onChange={(e) => handleCompanyChange(e.target.value)}
                      disabled={Boolean(presetCompanyId(preset)) && contextLocked}
                      className={INPUT}
                    >
                      <option value="">None</option>
                      {companies.map((c) => (
                        <option key={c.CompanyID} value={c.CompanyID}>
                          {c.Title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className={LABEL}>Opportunity</span>
                    <select
                      value={dealId}
                      onChange={(e) => handleDealChange(e.target.value)}
                      disabled={Boolean(presetDealId(preset))}
                      className={INPUT}
                    >
                      <option value="">None</option>
                      {pipelines.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.assetName?.trim() || p.code?.trim() || "Opportunity"}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block sm:col-span-2">
                    <span className={LABEL}>Project</span>
                    <select
                      value={projectId}
                      onChange={(e) => handleProjectChange(e.target.value)}
                      disabled={Boolean(preset?.ProjectId?.trim())}
                      className={INPUT}
                    >
                      <option value="">None</option>
                      {projectOptions.map((proj) => (
                        <option key={proj.id} value={proj.id}>
                          {proj.name && proj.name !== proj.id
                            ? `${proj.name} (${proj.id})`
                            : proj.id}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block sm:col-span-2">
                    <span className={LABEL}>People</span>
                    {selectedContacts.length > 0 ? (
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {selectedContacts.map((contact) => {
                          const name = contact.Title?.trim() || getContactDisplayName(contact);
                          return (
                            <span
                              key={contact.ContactID}
                              className="inline-flex items-center gap-1 border border-carbon-blue/12 bg-carbon-blue/[0.03] px-2 py-1 text-xs text-carbon-blue"
                            >
                              {name}
                              <button
                                type="button"
                                onClick={() => handleRemoveContact(contact.ContactID)}
                                className="text-carbon-blue/50 hover:text-carbon-blue"
                                aria-label={`Remove ${name}`}
                              >
                                <X className="size-3" />
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    ) : null}
                    <select
                      value=""
                      onChange={(e) => handleAddContact(e.target.value)}
                      className={INPUT}
                    >
                      <option value="">
                        {selectedContacts.length ? "Add another person" : "Add a person"}
                      </option>
                      {addableContacts.map((contact) => (
                        <option key={contact.ContactID} value={contact.ContactID}>
                          {contact.Title?.trim() || getContactDisplayName(contact)}
                          {contact.Email?.trim() ? ` · ${contact.Email.trim()}` : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </fieldset>

              {timing === "done" ? (
                <ActivityKnowledgeCapturePanel
                  activityType={displayType}
                  subject={title}
                  company={selectedCompany}
                  deal={selectedDeal}
                  contactName={
                    selectedContacts.length
                      ? selectedContacts
                          .map((contact) => contact.Title?.trim() || getContactDisplayName(contact))
                          .join(", ")
                      : undefined
                  }
                  existingNotes={notes}
                  onApply={(state) => {
                    setSummary(state.summary);
                    setNotes(state.notes);
                    setKeyDecisionsText(state.keyDecisionsText);
                    setAgreedActionsText(state.agreedActionsText);
                    setRisksText(state.risksText);
                    setNextAction(state.nextAction);
                    setDueDate(state.dueDate);
                    setFollowUp(state.followUp);
                    setAssessment(state.assessment);
                  }}
                />
              ) : null}

              <label className="block">
                <span className={LABEL}>{timing === "done" ? "What happened" : "Notes"}</span>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={timing === "done" ? 4 : 3}
                  placeholder={
                    timing === "done"
                      ? "What was discussed, decided, and observed"
                      : isTask
                        ? "Context the assignee needs"
                        : "Agenda or preparation notes"
                  }
                  className={TEXTAREA}
                />
              </label>

              {timing === "done" ? (
                <details className="group border border-carbon-blue/10">
                  <summary className="cursor-pointer list-none px-3 py-2 text-xs font-semibold text-carbon-blue/70 group-open:border-b group-open:border-carbon-blue/10">
                    What we learned — decisions, commitments, risks
                  </summary>
                  <div className="grid gap-3 p-3">
                    <label className="block">
                      <span className={LABEL}>One-line summary</span>
                      <input
                        type="text"
                        value={summary}
                        onChange={(e) => setSummary(e.target.value)}
                        placeholder="The one thing to remember — shown on the timeline"
                        className={INPUT}
                      />
                    </label>
                    <label className="block">
                      <span className={LABEL}>Decisions</span>
                      <textarea
                        value={keyDecisionsText}
                        onChange={(e) => setKeyDecisionsText(e.target.value)}
                        rows={2}
                        placeholder="One per line"
                        className={TEXTAREA}
                      />
                    </label>
                    <label className="block">
                      <span className={LABEL}>Commitments</span>
                      <textarea
                        value={agreedActionsText}
                        onChange={(e) => setAgreedActionsText(e.target.value)}
                        rows={2}
                        placeholder="One per line — add a date with “ | YYYY-MM-DD”"
                        className={TEXTAREA}
                      />
                    </label>
                    <label className="block">
                      <span className={LABEL}>Risks</span>
                      <textarea
                        value={risksText}
                        onChange={(e) => setRisksText(e.target.value)}
                        rows={2}
                        placeholder="One per line"
                        className={TEXTAREA}
                      />
                    </label>
                  </div>
                </details>
              ) : null}

              {showSmartAssistContext ? (
                resolution ? (
                  <SmartAssistResolutionCard resolution={resolution} onDismiss={() => setResolution(null)} />
                ) : (
                  <button type="button" disabled={resolving} onClick={askSmartAssist} className={SECONDARY_BUTTON}>
                    {resolving ? "Looking through mail, files and Teams…" : "Ask SmartAssist what we already know about this"}
                  </button>
                )
              ) : null}
            </>
          )}

          {isTask ? null : (
            <div className="grid gap-3 border-t border-carbon-blue/8 pt-3">
              <label className="flex cursor-pointer items-center gap-2 text-sm text-carbon-blue">
                <input
                  type="checkbox"
                  checked={followUp}
                  onChange={(e) => setFollowUp(e.target.checked)}
                  className="size-4 accent-upcycle-orange"
                />
                Needs a follow-up
              </label>
              {followUp ? (
                <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
                  <label className="block">
                    <span className={LABEL}>Next step</span>
                    <input
                      type="text"
                      value={nextAction}
                      onChange={(e) => setNextAction(e.target.value)}
                      placeholder="What happens next"
                      className={INPUT}
                    />
                  </label>
                  <label className="block">
                    <span className={LABEL}>By</span>
                    <RegionalDateInput value={dueDate} onValueChange={setDueDate} className={INPUT} />
                  </label>
                </div>
              ) : null}
            </div>
          )}

          {outlookPartialFailure ? (
            <div className="border border-amber-300 bg-amber-50/80 p-3 text-[12px] text-amber-950">
              <p className="font-semibold">
                Saved in SmartCRM ({outlookPartialFailure.activity.ActivityID}), but Outlook invite was not sent
              </p>
              <p className="mt-1 text-amber-900">{outlookPartialFailure.message}</p>
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                {outlookPartialFailure.reconsentUrl ? (
                  <a
                    href={outlookPartialFailure.reconsentUrl}
                    className="border border-upcycle-orange bg-upcycle-orange px-3 py-1 text-[11px] font-semibold text-white hover:opacity-90"
                  >
                    Reconnect Microsoft 365
                  </a>
                ) : null}
                <button
                  type="button"
                  disabled={retryingOutlook}
                  onClick={async () => {
                    setRetryingOutlook(true);
                    try {
                      const res = await fetch(
                        `/api/activities/${encodeURIComponent(outlookPartialFailure.activity.ActivityID)}/schedule-teams`,
                        {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({
                            title: outlookPartialFailure.title,
                            body: outlookPartialFailure.body,
                            isOnlineMeeting: activityType === "TEAMS_MEETING",
                          }),
                        },
                      );
                      const data = (await res.json().catch(() => null)) as {
                        ok?: boolean;
                        activity?: import("@/types/activity").Activity;
                        error?: string;
                        reconsentUrl?: string;
                      } | null;
                      if (res.ok && data?.ok) {
                        onCreated(data.activity ?? outlookPartialFailure.activity);
                        onClose();
                      } else {
                        setOutlookPartialFailure((prev) =>
                          prev
                            ? {
                                ...prev,
                                activity: data?.activity ?? prev.activity,
                                message: data?.error || prev.message,
                                reconsentUrl: data?.reconsentUrl ?? prev.reconsentUrl,
                              }
                            : null,
                        );
                      }
                    } finally {
                      setRetryingOutlook(false);
                    }
                  }}
                  className="border border-carbon-blue/25 bg-white px-3 py-1 text-[11px] font-semibold text-carbon-blue hover:border-upcycle-orange disabled:opacity-50"
                >
                  {retryingOutlook ? "Retrying…" : "Retry Outlook invite"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onCreated(outlookPartialFailure.activity);
                    onClose();
                  }}
                  className="text-[11px] font-medium text-carbon-blue/70 underline hover:text-carbon-blue"
                >
                  Keep in SmartCRM only
                </button>
              </div>
            </div>
          ) : null}

          {error ? <p className="text-[12px] text-orange-800">{error}</p> : null}
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-carbon-blue/10 px-5 py-3">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="border border-carbon-blue/15 px-3 py-1.5 text-xs font-semibold text-carbon-blue/60"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving || !canSave}
            onClick={() => void handleSubmit()}
            className="border border-upcycle-orange/30 bg-upcycle-orange px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
          >
            {saving
              ? "Saving…"
              : isProposingSlots
                ? "Prepare slot proposal in Outlook"
                : timing === "done"
                  ? "Save"
                  : isEvent
                    ? "Add to calendar"
                    : isMeeting && sendCalendarInvite
                      ? "Schedule & send invite"
                      : "Plan"}
          </button>
        </footer>
      </div>
    </div>
  );
}
