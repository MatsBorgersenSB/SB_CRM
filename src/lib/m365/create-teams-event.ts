import "server-only";

import {
  getStrictM365AccessToken,
  GraphApiError,
  graphRequestWithMeta,
  hasM365Scope,
} from "@/lib/m365-client";
import { CALENDAR_EVENT_SELECT, type GraphCalendarEvent } from "@/lib/m365/calendar-events";
import { getSessionAzureOid } from "@/lib/m365/session-graph-user";

/** Single-value extended property GUID for correlating SmartCRM Activity IDs on Graph events. */
export const SMARTCRM_ACTIVITY_EXTENDED_PROP_ID =
  "String {8b6f8a2e-4f4c-4c3e-9a4b-6f91c2a0d301} Name smartcrmActivityId";

export type CreatedTeamsCalendarEvent = {
  eventId: string;
  iCalUId: string | null;
  webLink: string | null;
  joinUrl: string | null;
  etag: string | null;
  changeKey: string | null;
  graphRequestId: string | null;
};

export type CreateTeamsCalendarEventErrorCode =
  | "NOT_CONNECTED"
  | "RECONSENT_REQUIRED"
  | "THROTTLED"
  | "INVALID_RECIPIENT"
  | "GRAPH_ERROR";

export type CreateTeamsCalendarEventResult =
  | { ok: true; event: CreatedTeamsCalendarEvent; reusedExisting?: boolean }
  | {
      ok: false;
      code: CreateTeamsCalendarEventErrorCode;
      message: string;
      graphRequestId?: string | null;
      reconsentUrl?: string;
    };

function wallClockUtc(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.replace(/Z$/, "");
  return date.toISOString().replace(/\.\d{3}Z$/, "");
}

function isValidEmailAddress(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

async function findExistingEventByActivityTag(
  accessToken: string,
  smartcrmActivityId: string,
): Promise<CreatedTeamsCalendarEvent | null> {
  const escaped = smartcrmActivityId.replace(/'/g, "''");
  const filter = `singleValueExtendedProperties/Any(ep: ep/id eq '${SMARTCRM_ACTIVITY_EXTENDED_PROP_ID}' and ep/value eq '${escaped}')`;
  try {
    const res = await graphRequestWithMeta<{ value?: GraphCalendarEvent[] }>(
      accessToken,
      `/me/events?$filter=${encodeURIComponent(filter)}&$select=${CALENDAR_EVENT_SELECT}&$top=1`,
      { headers: { Prefer: 'outlook.timezone="UTC"' } },
    );
    if (res.notModified) return null;
    const match = res.data.value?.[0];
    if (!match?.id) return null;
    return {
      eventId: match.id,
      iCalUId: match.iCalUId?.trim() || null,
      webLink: match.webLink?.trim() || null,
      joinUrl: match.onlineMeeting?.joinUrl?.trim() || match.onlineMeetingUrl?.trim() || null,
      etag: match["@odata.etag"] ?? res.etag ?? null,
      changeKey: match.changeKey ?? null,
      graphRequestId: res.graphRequestId,
    };
  } catch {
    return null;
  }
}

/**
 * Create an Outlook calendar event that is a Teams online meeting, with attendees.
 * Requires verified signed-in `userAzureOid` and delegated `Calendars.ReadWrite`.
 * Uses Graph `transactionId` + extended property pre-check to prevent duplicate external invites on retry.
 */
export async function createTeamsCalendarEvent(input: {
  subject: string;
  body: string;
  startIso: string;
  endIso: string;
  attendeeEmails: string[];
  userAzureOid?: string;
  transactionId?: string;
  smartcrmActivityId?: string;
  isRetry?: boolean;
  isOnlineMeeting?: boolean;
}): Promise<CreateTeamsCalendarEventResult> {
  const oid = input.userAzureOid ?? (await getSessionAzureOid().catch(() => undefined));
  const token = await getStrictM365AccessToken(oid);
  if (!token.ok) {
    const message =
      token.code === "ENCRYPTION_SECRET_MISSING"
        ? "This server is missing TOKEN_ENCRYPTION_SECRET and cannot read the saved Microsoft 365 connection."
        : token.code === "DECRYPT_FAILED"
          ? "The saved Microsoft 365 connection was encrypted with another secret. Reconnect Microsoft 365 to schedule Outlook meetings."
          : token.code === "REFRESH_FAILED"
            ? "Your Microsoft 365 session expired. Reconnect Microsoft 365 to schedule Outlook meetings."
            : "Connect your Microsoft 365 account in SmartCRM before scheduling Outlook meetings.";
    return {
      ok: false,
      code: "NOT_CONNECTED",
      message,
      reconsentUrl:
        token.code === "ENCRYPTION_SECRET_MISSING"
          ? undefined
          : "/api/auth/m365/login?prompt=consent",
    };
  }

  if (token.grantedScopes && !hasM365Scope(token.grantedScopes, "Calendars.ReadWrite")) {
    return {
      ok: false,
      code: "RECONSENT_REQUIRED",
      message: "Outlook calendar write permission (Calendars.ReadWrite) is required. Reconnect Microsoft 365 to grant access.",
      reconsentUrl: "/api/auth/m365/login?prompt=consent",
    };
  }

  const invalid = input.attendeeEmails
    .map((e) => e.trim())
    .filter((e) => Boolean(e) && !isValidEmailAddress(e));
  if (invalid.length > 0) {
    return {
      ok: false,
      code: "INVALID_RECIPIENT",
      message: `Invalid attendee email address: ${invalid[0]}`,
    };
  }

  // On retry, inspect mailbox first for an event already created with this SmartCRM Activity tag.
  if (input.isRetry && input.smartcrmActivityId) {
    const existing = await findExistingEventByActivityTag(token.accessToken, input.smartcrmActivityId);
    if (existing) {
      return { ok: true, event: existing, reusedExisting: true };
    }
  }

  const attendees = [
    ...new Set(
      input.attendeeEmails
        .map((address) => address.trim().toLowerCase())
        .filter((address) => isValidEmailAddress(address)),
    ),
  ].map((address) => ({
    emailAddress: { address },
    type: "required" as const,
  }));

  const includeTeams = input.isOnlineMeeting !== false;
  const payload: Record<string, unknown> = {
    subject: input.subject,
    body: {
      contentType: "HTML",
      content: input.body.replace(/\n/g, "<br/>"),
    },
    start: { dateTime: wallClockUtc(input.startIso), timeZone: "UTC" },
    end: { dateTime: wallClockUtc(input.endIso), timeZone: "UTC" },
    attendees,
    ...(includeTeams
      ? { isOnlineMeeting: true, onlineMeetingProvider: "teamsForBusiness" }
      : { isOnlineMeeting: false }),
  };

  if (input.transactionId?.trim()) {
    payload.transactionId = input.transactionId.trim();
  }
  if (input.smartcrmActivityId?.trim()) {
    payload.singleValueExtendedProperties = [
      {
        id: SMARTCRM_ACTIVITY_EXTENDED_PROP_ID,
        value: input.smartcrmActivityId.trim(),
      },
    ];
  }

  try {
    const res = await graphRequestWithMeta<GraphCalendarEvent>(
      token.accessToken,
      `/me/events?$select=${CALENDAR_EVENT_SELECT}`,
      {
        method: "POST",
        body: JSON.stringify(payload),
        retryOnThrottle: Boolean(input.transactionId),
        maxRetries: input.transactionId ? 2 : 0,
      },
    );

    if (res.notModified || !res.data?.id) {
      return {
        ok: false,
        code: "GRAPH_ERROR",
        message: "Microsoft Graph did not return an event ID.",
        graphRequestId: res.graphRequestId,
      };
    }

    return {
      ok: true,
      event: {
        eventId: res.data.id,
        iCalUId: res.data.iCalUId?.trim() || null,
        webLink: res.data.webLink?.trim() || null,
        joinUrl:
          res.data.onlineMeeting?.joinUrl?.trim() || res.data.onlineMeetingUrl?.trim() || null,
        etag: res.data["@odata.etag"] ?? res.etag ?? null,
        changeKey: res.data.changeKey ?? null,
        graphRequestId: res.graphRequestId,
      },
    };
  } catch (error) {
    if (error instanceof GraphApiError) {
      console.warn(
        JSON.stringify({
          event: "create_teams_event_failed",
          userAzureOid: oid,
          status: error.status,
          graphCode: error.graphCode,
          graphRequestId: error.graphRequestId,
          clientRequestId: error.clientRequestId,
        }),
      );
      if (error.isConsentRequired) {
        return {
          ok: false,
          code: "RECONSENT_REQUIRED",
          message: "Outlook calendar write permission was denied. Reconnect Microsoft 365 to grant Calendars.ReadWrite.",
          graphRequestId: error.graphRequestId,
          reconsentUrl: "/api/auth/m365/login?prompt=consent",
        };
      }
      if (error.isThrottled) {
        return {
          ok: false,
          code: "THROTTLED",
          message: "Microsoft 365 is temporarily busy. Retry sending the invite in a moment.",
          graphRequestId: error.graphRequestId,
        };
      }
      if (error.status === 400 && /recipient|email|attendee/i.test(error.message)) {
        return {
          ok: false,
          code: "INVALID_RECIPIENT",
          message: error.message,
          graphRequestId: error.graphRequestId,
        };
      }
      return {
        ok: false,
        code: "GRAPH_ERROR",
        message: error.message,
        graphRequestId: error.graphRequestId,
      };
    }

    return {
      ok: false,
      code: "GRAPH_ERROR",
      message: error instanceof Error ? error.message : "Could not create Outlook meeting.",
    };
  }
}
