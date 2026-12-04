import "server-only";

import type { Activity } from "@/types/activity";
import type { Company } from "@/types/company";
import { refreshLinkedActivity } from "@/lib/calendar-linking-service";
import { getVerifiedSessionUser } from "@/lib/m365/session-graph-user";

/**
 * Legacy adapter kept for backwards compatibility.
 *
 * Unprompted fuzzy calendar auto-matching is retired: an unlinked Activity is
 * never silently attached to a guessed Outlook event. If the Activity is
 * already linked via CalendarBinding / iCalUId, this refreshes it through
 * `CalendarLinkingService.refreshLinkedActivity`.
 */
export async function linkMatchingOutlookEventToActivity(
  activity: Activity,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _companies: Company[],
): Promise<{ activity: Activity; linked: boolean; joinUrl?: string; webLink?: string }> {
  const isAlreadyLinked = Boolean(
    activity.CalendarBinding?.isLinked || activity.OutlookICalUid || activity.TeamsEventId,
  );
  if (!isAlreadyLinked) {
    return { activity, linked: false };
  }

  const user = await getVerifiedSessionUser();
  if (!user) {
    return {
      activity,
      linked: true,
      joinUrl: activity.TeamsJoinUrl,
      webLink: activity.TeamsWebLink,
    };
  }

  const result = await refreshLinkedActivity({
    activityId: activity.ActivityID,
    userAzureOid: user.azureOid,
    force: false,
  });

  return {
    activity: result.activity,
    linked: Boolean(result.activity.CalendarBinding?.isLinked || result.activity.OutlookICalUid),
    joinUrl: result.activity.TeamsJoinUrl,
    webLink: result.activity.TeamsWebLink,
  };
}
