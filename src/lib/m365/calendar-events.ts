import "server-only";

import {
  getStrictM365AccessToken,
  GraphApiError,
  graphRequestWithMeta,
} from "@/lib/m365-client";
import { getSessionAzureOid } from "@/lib/m365/session-graph-user";
import {
  CALENDAR_EVENT_SELECT,
  CALENDAR_EVENT_SELECT_FIELDS,
  classifyEventSensitivity,
  computeRecurrenceInstanceKey,
  extractTeamsJoinUrl,
  graphEventAttendees,
  graphEventEndMs,
  graphEventStartMs,
  isSuggestionEligibleSensitivity,
  type CalendarSensitivityClass,
  type GraphCalendarAttendee,
  type GraphCalendarEvent,
  type NormalizedGraphAttendee,
} from "@/lib/m365/calendar-event-rules";

export {
  CALENDAR_EVENT_SELECT,
  CALENDAR_EVENT_SELECT_FIELDS,
  classifyEventSensitivity,
  computeRecurrenceInstanceKey,
  extractTeamsJoinUrl,
  graphEventAttendees,
  graphEventEndMs,
  graphEventStartMs,
  isSuggestionEligibleSensitivity,
  type CalendarSensitivityClass,
  type GraphCalendarAttendee,
  type GraphCalendarEvent,
  type NormalizedGraphAttendee,
};

export async function listMailboxEventsAround(
  aroundIso: string,
  windowHours = 12,
  explicitAzureOid?: string,
): Promise<GraphCalendarEvent[]> {
  const around = new Date(aroundIso);
  if (Number.isNaN(around.getTime())) return [];

  const oid = explicitAzureOid ?? (await getSessionAzureOid().catch(() => undefined));
  const token = await getStrictM365AccessToken(oid);
  if (!token.ok) return [];

  const pad = Math.max(1, windowHours) * 60 * 60 * 1000;
  const start = new Date(around.getTime() - pad).toISOString();
  const end = new Date(around.getTime() + pad).toISOString();
  const path =
    `/me/calendarView?startDateTime=${encodeURIComponent(start)}` +
    `&endDateTime=${encodeURIComponent(end)}` +
    `&$select=${CALENDAR_EVENT_SELECT}&$top=50&$orderby=start/dateTime`;

  try {
    const res = await graphRequestWithMeta<{ value?: GraphCalendarEvent[] }>(
      token.accessToken,
      path,
      { headers: { Prefer: 'outlook.timezone="UTC"' } },
    );
    if (res.notModified) return [];
    return (res.data.value ?? []).filter(
      (row) => Boolean(row?.id) && isSuggestionEligibleSensitivity(row.sensitivity),
    );
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: "calendar_view_around_failed",
        userAzureOid: oid,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return [];
  }
}

const MAX_CALENDAR_VIEW_PAGES = 5;
const MAX_CALENDAR_VIEW_EVENTS = 500;

export async function listMailboxEventsInRange(
  startIso: string,
  endIso: string,
  top = 100,
  explicitAzureOid?: string,
): Promise<{
  connected: boolean;
  events: GraphCalendarEvent[];
  truncated: boolean;
  errorCode?: string;
}> {
  const oid = explicitAzureOid ?? (await getSessionAzureOid().catch(() => undefined));
  const token = await getStrictM365AccessToken(oid);
  if (!token.ok) {
    return { connected: false, events: [], truncated: false, errorCode: token.code };
  }

  const pageSize = Math.min(Math.max(top, 1), 100);
  let nextPath: string | null =
    `/me/calendarView?startDateTime=${encodeURIComponent(startIso)}` +
    `&endDateTime=${encodeURIComponent(endIso)}` +
    `&$select=${CALENDAR_EVENT_SELECT}&$top=${pageSize}&$orderby=start/dateTime`;

  const collected: GraphCalendarEvent[] = [];
  let pageCount = 0;
  let truncated = false;

  try {
    while (nextPath && pageCount < MAX_CALENDAR_VIEW_PAGES && collected.length < MAX_CALENDAR_VIEW_EVENTS) {
      pageCount += 1;
      const pagePath: string = nextPath;
      const res = await graphRequestWithMeta<{
        value?: GraphCalendarEvent[];
        "@odata.nextLink"?: string;
      }>(token.accessToken, pagePath, {
        headers: { Prefer: 'outlook.timezone="UTC"' },
      });
      if (res.notModified) break;
      for (const row of res.data.value ?? []) {
        if (!row?.id) continue;
        // Private, personal, and confidential are excluded from suggestion lists.
        if (!isSuggestionEligibleSensitivity(row.sensitivity)) continue;
        collected.push(row);
        if (collected.length >= MAX_CALENDAR_VIEW_EVENTS) {
          truncated = true;
          break;
        }
      }
      nextPath = res.data["@odata.nextLink"] ?? null;
    }
    if (nextPath) truncated = true;

    return {
      connected: true,
      events: collected,
      truncated,
    };
  } catch (error) {
    const graphErr = error instanceof GraphApiError ? error : null;
    console.warn(
      JSON.stringify({
        event: "calendar_view_range_failed",
        userAzureOid: oid,
        status: graphErr?.status ?? null,
        graphCode: graphErr?.graphCode ?? null,
        graphRequestId: graphErr?.graphRequestId ?? null,
        clientRequestId: graphErr?.clientRequestId ?? null,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return {
      connected: false,
      events: [],
      truncated: false,
      errorCode: graphErr?.isConsentRequired
        ? "RECONSENT_REQUIRED"
        : graphErr?.isThrottled
          ? "THROTTLED"
          : "GRAPH_ERROR",
    };
  }
}

export type FetchMailboxEventResult =
  | { ok: true; notModified: true; etag: string | null; graphRequestId: string | null }
  | { ok: true; notModified: false; event: GraphCalendarEvent; etag: string | null; graphRequestId: string | null }
  | { ok: false; code: "NOT_CONNECTED" | "RECONSENT_REQUIRED" | "NOT_FOUND" | "THROTTLED" | "GRAPH_ERROR"; message: string; graphRequestId?: string | null };

export async function getMailboxEventByIdWithEtag(input: {
  userAzureOid: string;
  eventId: string;
  etag?: string | null;
  includeBody?: boolean;
}): Promise<FetchMailboxEventResult> {
  const id = input.eventId.trim();
  if (!id) {
    return { ok: false, code: "NOT_FOUND", message: "Event ID is required." };
  }
  const token = await getStrictM365AccessToken(input.userAzureOid);
  if (!token.ok) {
    return { ok: false, code: "NOT_CONNECTED", message: "Microsoft 365 is not connected for this account." };
  }

  const select = input.includeBody ? `${CALENDAR_EVENT_SELECT},body` : CALENDAR_EVENT_SELECT;
  const headers: Record<string, string> = { Prefer: 'outlook.timezone="UTC"' };
  if (input.etag?.trim()) {
    headers["If-None-Match"] = input.etag.trim();
  }

  try {
    const res = await graphRequestWithMeta<GraphCalendarEvent>(
      token.accessToken,
      `/me/events/${encodeURIComponent(id)}?$select=${select}`,
      { headers },
    );
    if (res.notModified) {
      return {
        ok: true,
        notModified: true,
        etag: res.etag ?? input.etag ?? null,
        graphRequestId: res.graphRequestId,
      };
    }
    return {
      ok: true,
      notModified: false,
      event: res.data,
      etag: res.etag,
      graphRequestId: res.graphRequestId,
    };
  } catch (error) {
    if (error instanceof GraphApiError) {
      if (error.isNotFound) {
        return { ok: false, code: "NOT_FOUND", message: error.message, graphRequestId: error.graphRequestId };
      }
      if (error.isConsentRequired) {
        return { ok: false, code: "RECONSENT_REQUIRED", message: error.message, graphRequestId: error.graphRequestId };
      }
      if (error.isThrottled) {
        return { ok: false, code: "THROTTLED", message: error.message, graphRequestId: error.graphRequestId };
      }
      return { ok: false, code: "GRAPH_ERROR", message: error.message, graphRequestId: error.graphRequestId };
    }
    return {
      ok: false,
      code: "GRAPH_ERROR",
      message: error instanceof Error ? error.message : "Failed to load Outlook event.",
    };
  }
}

export async function findMailboxEventByICalUId(input: {
  userAzureOid: string;
  iCalUId: string;
  occurrenceKey?: string | null;
}): Promise<FetchMailboxEventResult> {
  const uid = input.iCalUId.trim();
  if (!uid) return { ok: false, code: "NOT_FOUND", message: "iCalUId is required." };

  const token = await getStrictM365AccessToken(input.userAzureOid);
  if (!token.ok) {
    return { ok: false, code: "NOT_CONNECTED", message: "Microsoft 365 is not connected for this account." };
  }

  const escapedUid = uid.replace(/'/g, "''");
  const path =
    `/me/events?$filter=${encodeURIComponent(`iCalUId eq '${escapedUid}'`)}` +
    `&$select=${CALENDAR_EVENT_SELECT}&$top=25`;

  try {
    const res = await graphRequestWithMeta<{ value?: GraphCalendarEvent[] }>(
      token.accessToken,
      path,
      { headers: { Prefer: 'outlook.timezone="UTC"' } },
    );
    if (res.notModified) {
      return { ok: false, code: "NOT_FOUND", message: "Event not found." };
    }
    const candidates = (res.data.value ?? []).filter((e) => Boolean(e?.id));
    if (candidates.length === 0) {
      return { ok: false, code: "NOT_FOUND", message: "Event not found in mailbox.", graphRequestId: res.graphRequestId };
    }
    const wantedKey = input.occurrenceKey?.trim();
    const exact =
      (wantedKey
        ? candidates.find((c) => computeRecurrenceInstanceKey(c) === wantedKey)
        : undefined) ??
      candidates.find((c) => c.type !== "seriesMaster") ??
      candidates[0]!;
    return {
      ok: true,
      notModified: false,
      event: exact,
      etag: exact["@odata.etag"] ?? res.etag,
      graphRequestId: res.graphRequestId,
    };
  } catch (error) {
    if (error instanceof GraphApiError) {
      return {
        ok: false,
        code: error.isConsentRequired
          ? "RECONSENT_REQUIRED"
          : error.isThrottled
            ? "THROTTLED"
            : "GRAPH_ERROR",
        message: error.message,
        graphRequestId: error.graphRequestId,
      };
    }
    return {
      ok: false,
      code: "GRAPH_ERROR",
      message: error instanceof Error ? error.message : "Failed to query mailbox by iCalUId.",
    };
  }
}

export async function getMailboxEventById(
  eventId: string,
  explicitAzureOid?: string,
): Promise<GraphCalendarEvent | null> {
  const oid = explicitAzureOid ?? (await getSessionAzureOid().catch(() => undefined));
  if (!oid) return null;
  const res = await getMailboxEventByIdWithEtag({
    userAzureOid: oid,
    eventId,
    includeBody: true,
  });
  return res.ok && !res.notModified ? res.event : null;
}
