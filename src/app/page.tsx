import { DashboardShell } from "@/components/layout/dashboard-shell";
import {
  compactCorrespondenceForLists,
  type CorrespondenceByCompanyId,
} from "@/lib/company-correspondence";
import { loadCorrespondenceEvidenceByCompanyId } from "@/lib/company-correspondence-data";
import { readLiveFocusContext, readLiveSmartDocsLibrary } from "@/lib/prisma-data";
import {
  loadMailFilingGapSignals,
  loadRecentInboundMailSignals,
} from "@/lib/inbound-mail-attention-data";
import type { MailFilingGapSignal } from "@/lib/mail-filing-gaps";
import type { InboundMailAttentionSignal } from "@/lib/inbound-mail-attention";
import { listPendingTenders } from "@/lib/tenders/queries";
import { loadStoredMailForActivities } from "@/lib/commitment-mail-evidence-data";
import { readAssignableStandardBioUsers } from "@/lib/standard-bio-users-server";
import type { AttentionStoredMail } from "@/types/attention-item";
import type { StandardBioUserRecord } from "@/types/user-access";
import type { Activity } from "@/types/activity";
import type { CommercialPackage } from "@/types/commercial-package";
import type { Company } from "@/types/company";
import type { PipelineRow } from "@/types/pipeline";
import type { SmartDocLibraryRecord } from "@/types/smartdoc-library";
import type { TenderListItem } from "@/lib/tenders/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const EMPTY_FOCUS = {
  companies: [] as Company[],
  pipelines: [] as PipelineRow[],
  activities: [] as Activity[],
  commercialPackages: [] as CommercialPackage[],
};

type Feed<T> = { value: T; failed: boolean };

function settle<T>(promise: Promise<T>, fallback: T, label: string): Promise<Feed<T>> {
  return promise.then(
    (value) => ({ value, failed: false }),
    (error) => {
      console.warn(
        `[today] ${label} unavailable`,
        error instanceof Error ? error.message : error,
      );
      return { value: fallback, failed: true };
    },
  );
}

function withTimeout<T>(
  promise: Promise<Feed<T>>,
  ms: number,
  fallback: T,
  label: string,
): Promise<Feed<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<Feed<T>>((resolve) => {
    timer = setTimeout(() => {
      console.warn(`[today] ${label} timed out after ${ms}ms`);
      resolve({ value: fallback, failed: true });
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export default async function Home() {
  const emptyDocs: SmartDocLibraryRecord[] = [];
  const emptyTenders: TenderListItem[] = [];
  const emptyInbound: InboundMailAttentionSignal[] = [];
  const emptyFilingGaps: MailFilingGapSignal[] = [];
  const emptyCorrespondence: CorrespondenceByCompanyId = {};
  const emptyStoredMail: Record<string, AttentionStoredMail> = {};
  const emptyUsers: StandardBioUserRecord[] = [];

  const focusPromise = withTimeout(
    settle(readLiveFocusContext(), EMPTY_FOCUS, "focus"),
    8000,
    EMPTY_FOCUS,
    "focus",
  );
  const correspondencePromise = focusPromise.then((focus) =>
    withTimeout(
      settle(
        loadCorrespondenceEvidenceByCompanyId(focus.value.companies, { take: 1000 }).then(
          compactCorrespondenceForLists,
        ),
        emptyCorrespondence,
        "correspondence",
      ),
      8000,
      emptyCorrespondence,
      "correspondence",
    ),
  );

  const storedMailPromise = focusPromise.then((focus) =>
    withTimeout(
      settle(
        loadStoredMailForActivities(focus.value.activities),
        emptyStoredMail,
        "stored mail",
      ),
      4000,
      emptyStoredMail,
      "stored mail",
    ),
  );

  const [
    focusFeed,
    smartDocsFeed,
    tendersFeed,
    inboundMailFeed,
    mailFilingGapsFeed,
    correspondenceFeed,
    storedMailFeed,
    assignableUsersFeed,
  ] =
    await Promise.all([
    focusPromise,
    withTimeout(
      settle(readLiveSmartDocsLibrary(), emptyDocs, "SmartDocs"),
      4000,
      emptyDocs,
      "SmartDocs",
    ),
    withTimeout(
      settle(
        listPendingTenders({ take: 12, expire: false }),
        emptyTenders,
        "tenders",
      ),
      4000,
      emptyTenders,
      "tenders",
    ),
    withTimeout(
      settle(loadRecentInboundMailSignals(), emptyInbound, "inbound mail"),
      4000,
      emptyInbound,
      "inbound mail",
    ),
    withTimeout(
      settle(loadMailFilingGapSignals(), emptyFilingGaps, "mail filing gaps"),
      4000,
      emptyFilingGaps,
      "mail filing gaps",
    ),
    correspondencePromise,
    storedMailPromise,
    withTimeout(
      settle(readAssignableStandardBioUsers(), emptyUsers, "colleagues"),
      4000,
      emptyUsers,
      "colleagues",
    ),
  ]);
  const focus = focusFeed.value;
  const companies = focus.companies;
  const pipelines = focus.pipelines;
  const activities = focus.activities;
  const commercialPackages = focus.commercialPackages;
  const loadFailures = [
    focusFeed.failed ? "what needs attention" : null,
    smartDocsFeed.failed ? "SmartDocs" : null,
    tendersFeed.failed ? "tenders" : null,
    inboundMailFeed.failed ? "inbound mail" : null,
    mailFilingGapsFeed.failed ? "mail filing gaps" : null,
    correspondenceFeed.failed ? "mail" : null,
    storedMailFeed.failed ? "stored mail" : null,
  ].filter((label): label is string => Boolean(label));

  return (
    <DashboardShell
      companies={companies}
      pipelines={pipelines}
      activities={activities}
      commercialPackages={commercialPackages}
      smartDocs={smartDocsFeed.value}
      tenders={tendersFeed.value}
      inboundMail={inboundMailFeed.value}
      mailFilingGaps={mailFilingGapsFeed.value}
      correspondenceByCompanyId={correspondenceFeed.value}
      storedMailByActivityId={storedMailFeed.value}
      assignableUsers={assignableUsersFeed.value}
      loadFailures={loadFailures}
    />
  );
}
