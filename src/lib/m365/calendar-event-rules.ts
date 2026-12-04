export type GraphCalendarAttendee = {
  emailAddress?: { address?: string; name?: string };
  type?: "required" | "optional" | "resource" | string;
  status?: { response?: string; time?: string };
};

export type GraphCalendarEvent = {
  id: string;
  iCalUId?: string;
  type?: "singleInstance" | "occurrence" | "exception" | "seriesMaster" | string;
  seriesMasterId?: string | null;
  originalStart?: string | null;
  subject?: string;
  webLink?: string;
  isOnlineMeeting?: boolean;
  onlineMeetingUrl?: string;
  onlineMeeting?: { joinUrl?: string };
  bodyPreview?: string;
  body?: { content?: string };
  start?: { dateTime?: string; timeZone?: string };
  end?: { dateTime?: string; timeZone?: string };
  location?: { displayName?: string };
  organizer?: { emailAddress?: { address?: string; name?: string } };
  isOrganizer?: boolean;
  sensitivity?: "normal" | "personal" | "private" | "confidential" | string;
  isCancelled?: boolean;
  isDraft?: boolean;
  changeKey?: string;
  lastModifiedDateTime?: string;
  "@odata.etag"?: string;
  attendees?: GraphCalendarAttendee[];
};

export type CalendarSensitivityClass = "eligible" | "warn_confirm" | "excluded";

export const CALENDAR_EVENT_SELECT_FIELDS = [
  "id",
  "iCalUId",
  "type",
  "seriesMasterId",
  "originalStart",
  "subject",
  "start",
  "end",
  "webLink",
  "isOnlineMeeting",
  "onlineMeeting",
  "onlineMeetingUrl",
  "attendees",
  "organizer",
  "isOrganizer",
  "sensitivity",
  "isCancelled",
  "isDraft",
  "changeKey",
  "lastModifiedDateTime",
  "location",
  "bodyPreview",
] as const;

export const CALENDAR_EVENT_SELECT = CALENDAR_EVENT_SELECT_FIELDS.join(",");

function graphDateMs(point?: { dateTime?: string; timeZone?: string }): number {
  const raw = point?.dateTime?.trim();
  if (!raw) return Number.NaN;
  const withZone = /Z$/i.test(raw) || /[+-]\d{2}:\d{2}$/.test(raw) ? raw : `${raw}Z`;
  const date = new Date(withZone);
  return date.getTime();
}

export function graphEventStartMs(event: GraphCalendarEvent): number {
  return graphDateMs(event.start);
}

export function graphEventEndMs(event: GraphCalendarEvent): number {
  return graphDateMs(event.end);
}

/**
 * Policy locked in design doc:
 * - `private` and `personal`: excluded everywhere
 * - `confidential`: excluded from automatic suggestions; allowed only via explicit opt-in with warning
 * - `normal` (or unset): eligible
 */
export function classifyEventSensitivity(
  sensitivity: string | null | undefined,
): CalendarSensitivityClass {
  const normalized = (sensitivity ?? "normal").trim().toLowerCase();
  if (normalized === "private" || normalized === "personal") return "excluded";
  if (normalized === "confidential") return "warn_confirm";
  return "eligible";
}

export function isSuggestionEligibleSensitivity(
  sensitivity: string | null | undefined,
): boolean {
  return classifyEventSensitivity(sensitivity) === "eligible";
}

/**
 * Compute durable occurrence key for `(outlookICalUid, outlookRecurrenceInstanceKey)`.
 * Returns `null` for `seriesMaster` items (blocked in v1).
 */
export function computeRecurrenceInstanceKey(
  event: Pick<GraphCalendarEvent, "type" | "originalStart" | "start">,
): string | null {
  const kind = (event.type ?? "singleInstance").trim();
  if (kind === "seriesMaster") return null;
  if (kind === "occurrence" || kind === "exception") {
    const rawOriginal = event.originalStart?.trim();
    if (rawOriginal) {
      const ms = Date.parse(rawOriginal);
      return Number.isFinite(ms) ? new Date(ms).toISOString() : rawOriginal;
    }
    const startMs = graphEventStartMs(event as GraphCalendarEvent);
    return Number.isFinite(startMs) ? new Date(startMs).toISOString() : "occurrence";
  }
  return "single";
}

export function extractTeamsJoinUrl(event: GraphCalendarEvent): string | null {
  const direct =
    event.onlineMeeting?.joinUrl?.trim() || event.onlineMeetingUrl?.trim() || "";
  if (direct) return direct;
  const blob = `${event.body?.content ?? ""} ${event.bodyPreview ?? ""}`;
  const match = blob.match(/https:\/\/teams\.microsoft\.com\/[^\s"'<>\\]+/i);
  return match?.[0]?.replace(/&amp;/g, "&") ?? null;
}

export type NormalizedGraphAttendee = {
  email: string;
  name: string;
  type: string;
  responseStatus: string | null;
};

/**
 * Extract attendees from a Graph event, excluding Exchange resource mailboxes (`type === "resource"`).
 */
export function graphEventAttendees(
  event: GraphCalendarEvent,
): NormalizedGraphAttendee[] {
  const rows: NormalizedGraphAttendee[] = [];
  const seen = new Set<string>();
  for (const attendee of event.attendees ?? []) {
    const attendeeType = (attendee.type ?? "required").trim().toLowerCase();
    if (attendeeType === "resource") continue;
    const email = attendee.emailAddress?.address?.trim().toLowerCase() ?? "";
    if (!email.includes("@") || seen.has(email)) continue;
    seen.add(email);
    rows.push({
      email,
      name: attendee.emailAddress?.name?.trim() || email,
      type: attendeeType,
      responseStatus: attendee.status?.response?.trim().toLowerCase() || null,
    });
  }
  return rows;
}
