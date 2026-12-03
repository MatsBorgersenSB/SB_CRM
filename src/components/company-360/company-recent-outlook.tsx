"use client";

import { formatDateTime } from "@/lib/regional-format-preference";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AUTH_ROLE_HEADER } from "@/lib/api-auth";
import { laterIso } from "@/lib/contact-360-verdict";
import { getContactDisplayName, type Contact } from "@/types/contact";
import type { UserRole } from "@/types/auth";
import type { SentimentGrade } from "@/generated/prisma";
import { ThreadCorrespondencePreview } from "@/components/emails/thread-correspondence-preview";
import { EmailMessageActions } from "@/components/emails/email-message-actions";
import { MailAttachmentBadge } from "@/components/emails/mail-attachment-badge";
import {
  filterAndSortMailThreads,
  MailSmartFilterBar,
  newestMessageInList,
  useMailSmartFilters,
} from "@/components/emails/mail-smart-filters";
import type { EmailMessageIntelligenceDto } from "@/lib/email-intelligence-data";
import {
  buildMailOpportunityDraft,
  linkMailConversationToOpportunity,
  mailOpportunityImpact,
  matchingOpportunityForTopic,
  type MailOpportunityDraft,
} from "@/lib/mail-opportunity-draft";
import { EMAILS_REFRESH_EVENT } from "@/lib/mail-creation-helpers";
import type { PipelineRow } from "@/types/pipeline";
import { contact360Href, deal360Href, project360Href } from "@/types/relationship-navigation";

type CompanyEmailMessage = {
  id: string;
  conversationId: string;
  opportunityId: string | null;
  opportunityName: string | null;
  projectId: string | null;
  projectName: string | null;
  contactId: string | null;
  contactName: string | null;
  contactPhone: string | null;
  subject: string;
  bodyPreview: string | null;
  webLink?: string | null;
  senderEmail: string;
  recipientEmails: string[];
  sentAt: string;
  sentiment: SentimentGrade;
  isOutbound: boolean;
  isInternalOnly?: boolean;
  isDeletedInSource: boolean;
  hasAttachments?: boolean | null;
  attachments?: EmailMessageIntelligenceDto["attachments"];
  attachmentLedger?: EmailMessageIntelligenceDto["attachmentLedger"];
};

type CompanyEmailThread = {
  conversationId: string;
  summary: {
    subject: string;
    messageCount: number;
    latestSentAt: string;
  } | null;
  messages: CompanyEmailMessage[];
};

function formatSentAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Time unknown";
  return formatDateTime(date);
}

function normalizeEmail(value: string | null | undefined): string {
  return value?.trim().toLowerCase() ?? "";
}

function messageTouchesContact(message: CompanyEmailMessage, contact: Contact): boolean {
  const email = normalizeEmail(contact.Email);
  if (!email) return false;
  if (normalizeEmail(message.senderEmail) === email) return true;
  return message.recipientEmails.some((address) => normalizeEmail(address) === email);
}

/**
 * Thin company-lens Outlook threads. Tagging stays on the person page.
 */
export function CompanyRecentOutlook({
  companyId,
  contacts,
  role,
  deals = [],
  canCreateOpportunity = false,
  reloadToken = 0,
  onCreateFromMail,
  onLatestMailAt,
  onContactLastMail,
  focusMailId = null,
}: {
  companyId: string;
  contacts: Contact[];
  role: UserRole;
  deals?: PipelineRow[];
  /** Sell-to company and the user may open a deal. The user still confirms. */
  canCreateOpportunity?: boolean;
  reloadToken?: number;
  onCreateFromMail?: (draft: MailOpportunityDraft) => void;
  onLatestMailAt?: (sentAt: string | null) => void;
  onContactLastMail?: (byContactId: Record<string, string>) => void;
  /** Open this synced mail (Attention / bell `?mail=`). */
  focusMailId?: string | null;
}) {
  const [threads, setThreads] = useState<CompanyEmailThread[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [linkingId, setLinkingId] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const {
    state: filterState,
    searchQuery,
    setSearchQuery,
    sentimentFilter,
    setSentimentFilter,
    directionFilter,
    setDirectionFilter,
    deletedFilter,
    setDeletedFilter,
    domainFilter,
    setDomainFilter,
    dateSort,
    setDateSort,
    activeFilters,
    resetFilters,
  } = useMailSmartFilters();
  const latestMailRef = useRef<string | null>(null);
  const contactMailRef = useRef<string>("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/companies/${encodeURIComponent(companyId)}/emails`,
        { headers: { [AUTH_ROLE_HEADER]: role } },
      );
      const payload = (await response.json()) as {
        error?: string;
        threads?: CompanyEmailThread[];
      };
      if (!response.ok) {
        throw new Error(payload.error || "Could not load Outlook mail.");
      }
      setThreads(payload.threads ?? []);
    } catch (err) {
      setThreads([]);
      setError(err instanceof Error ? err.message : "Could not load Outlook mail.");
    } finally {
      setLoading(false);
    }
  }, [companyId, role]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load initial threads on mount/reloadToken
    void load();
  }, [load, reloadToken]);

  useEffect(() => {
    const onRefresh = () => {
      void load();
    };
    window.addEventListener(EMAILS_REFRESH_EVENT, onRefresh);
    return () => window.removeEventListener(EMAILS_REFRESH_EVENT, onRefresh);
  }, [load]);

  const attachMail = async (conversationId: string, opportunityId: string) => {
    setLinkingId(conversationId);
    setLinkError(null);
    try {
      await linkMailConversationToOpportunity(conversationId, opportunityId, role);
      await load();
    } catch (err) {
      setLinkError(err instanceof Error ? err.message : "Could not attach this mail");
    } finally {
      setLinkingId(null);
    }
  };

  useEffect(() => {
    if (!focusMailId) return;
    const focusedMsg = threads
      .flatMap((thread) => thread.messages)
      .find((message) => message.id === focusMailId);
    if (!focusedMsg) return;
    if (focusedMsg.isInternalOnly) setDomainFilter("all");
    if (focusedMsg.isDeletedInSource) setDeletedFilter("all");
  }, [focusMailId, threads, setDomainFilter, setDeletedFilter]);

  const totalMessages = useMemo(
    () => threads.reduce((sum, thread) => sum + thread.messages.length, 0),
    [threads],
  );

  const visibleThreads = useMemo(() => {
    const filtered = filterAndSortMailThreads(threads, filterState);
    if (!focusMailId) return filtered;
    const focused = filtered.find((thread) =>
      thread.messages.some((message) => message.id === focusMailId),
    );
    if (!focused) return filtered;
    return [focused, ...filtered.filter((thread) => thread !== focused)];
  }, [threads, filterState, focusMailId]);

  const filteredMessagesCount = useMemo(
    () => visibleThreads.reduce((sum, thread) => sum + thread.messages.length, 0),
    [visibleThreads],
  );

  useEffect(() => {
    if (!focusMailId || loading) return;
    window.requestAnimationFrame(() => {
      document.getElementById(`mail-${focusMailId}`)?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    });
  }, [focusMailId, loading, visibleThreads]);

  useEffect(() => {
    if (loading || error) return;
    let latest: string | null = null;
    for (const thread of threads) {
      for (const message of thread.messages) {
        if (message.isInternalOnly) continue;
        latest = laterIso(latest, message.sentAt);
      }
    }
    if (!latest || latest === latestMailRef.current) return;
    latestMailRef.current = latest;
    onLatestMailAt?.(latest);
  }, [threads, onLatestMailAt, loading, error]);

  useEffect(() => {
    if (loading || error) return;
    const next: Record<string, string> = {};
    for (const contact of contacts) {
      let latest: string | null = null;
      for (const thread of threads) {
        for (const message of thread.messages) {
          if (!messageTouchesContact(message, contact)) continue;
          latest = laterIso(latest, message.sentAt);
        }
      }
      if (latest) next[contact.ContactID] = latest;
    }
    if (Object.keys(next).length === 0) return;
    const serialized = JSON.stringify(next);
    if (serialized === contactMailRef.current) return;
    contactMailRef.current = serialized;
    onContactLastMail?.(next);
  }, [contacts, threads, onContactLastMail, loading, error]);

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/60">
          Recent Outlook
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/65 hover:text-upcycle-orange"
          >
            Refresh
          </button>
        </div>
      </div>

      <div className="mb-3">
        <MailSmartFilterBar
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          sentimentFilter={sentimentFilter}
          onSentimentChange={setSentimentFilter}
          directionFilter={directionFilter}
          onDirectionChange={setDirectionFilter}
          deletedFilter={deletedFilter}
          onDeletedChange={setDeletedFilter}
          domainFilter={domainFilter}
          onDomainChange={setDomainFilter}
          dateSort={dateSort}
          onDateSortChange={setDateSort}
          filteredCount={filteredMessagesCount}
          totalCount={totalMessages}
          activeFilters={activeFilters}
          onClearAll={resetFilters}
          entityLabel="Emails"
          compact
        />
      </div>

      {loading ? (
        <p className="text-[13px] text-carbon-blue/65">Loading Outlook threads…</p>
      ) : null}
      {error ? <p className="text-[13px] text-red-700/80">{error}</p> : null}

      {!loading && !error && totalMessages === 0 ? (
        <p className="text-[13px] leading-relaxed text-carbon-blue/55">
          No synced Outlook mail for this company yet. Save mail from Outlook, then refresh.
        </p>
      ) : !loading && !error && visibleThreads.length === 0 ? (
        <p className="text-[13px] leading-relaxed text-carbon-blue/55">
          No emails match the active filters.
        </p>
      ) : null}

      <ul className="mt-2 flex flex-col gap-2">
        {visibleThreads.map((thread) => {
          const latest =
            newestMessageInList(thread.messages) ?? thread.messages[0]!;
          const displayMessage =
            (focusMailId
              ? thread.messages.find((message) => message.id === focusMailId)
              : null) ?? latest;
          const isFocused = Boolean(focusMailId && displayMessage.id === focusMailId);
          const subject =
            thread.summary?.subject ||
            displayMessage.subject.replace(/^Re:\s*/i, "").trim() ||
            displayMessage.subject;
          const matchedContact = contacts.find((contact) =>
            messageTouchesContact(displayMessage, contact),
          );

          return (
            <li
              id={`mail-${displayMessage.id}`}
              key={thread.conversationId}
              className={
                isFocused
                  ? "border border-upcycle-orange/40 bg-upcycle-orange/[0.06] px-3 py-2"
                  : "border border-carbon-blue/10 bg-carbon-blue/[0.02] px-3 py-2"
              }
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-carbon-blue">
                  {subject}
                  <MailAttachmentBadge messages={thread.messages} />
                </p>
                <p className="text-[11px] text-carbon-blue/65">
                  {formatSentAt(
                    dateSort === "asc"
                      ? (thread.messages[0]?.sentAt ?? latest.sentAt)
                      : (thread.summary?.latestSentAt ?? latest.sentAt),
                  )}
                </p>
              </div>
              <p className="mt-0.5 text-[12px] text-carbon-blue/50">
                {displayMessage.isOutbound ? "Outbound" : "Inbound"} ·{" "}
                {thread.summary?.messageCount ?? thread.messages.length} message
                {(thread.summary?.messageCount ?? thread.messages.length) === 1 ? "" : "s"}
                {matchedContact ? (
                  <>
                    {" "}
                    ·{" "}
                    <Link
                      href={contact360Href(matchedContact.ContactID, companyId)}
                      className="font-medium text-upcycle-orange hover:underline"
                    >
                      {getContactDisplayName(matchedContact)}
                    </Link>
                  </>
                ) : displayMessage.contactName ? (
                  <> · {displayMessage.contactName}</>
                ) : null}
                {displayMessage.opportunityId && displayMessage.opportunityName ? (
                  <>
                    {" "}
                    ·{" "}
                    <Link
                      href={deal360Href(displayMessage.opportunityId)}
                      className="font-medium text-upcycle-orange hover:underline"
                    >
                      {displayMessage.opportunityName}
                    </Link>
                  </>
                ) : null}
                {displayMessage.projectId && displayMessage.projectName ? (
                  <>
                    {" "}
                    ·{" "}
                    <Link
                      href={project360Href(displayMessage.projectId)}
                      className="font-medium text-upcycle-orange hover:underline"
                    >
                      {displayMessage.projectName}
                    </Link>
                  </>
                ) : null}
              </p>
              <ThreadCorrespondencePreview
                messages={thread.messages}
                contactName={
                  matchedContact
                    ? getContactDisplayName(matchedContact)
                    : displayMessage.contactName
                }
                role={role}
                autoExpand={isFocused}
                dateSort={dateSort}
              />
              {!displayMessage.isDeletedInSource ? (
                <MailThreadActions
                  toEmail={
                    displayMessage.isOutbound
                      ? displayMessage.recipientEmails[0] ?? matchedContact?.Email ?? ""
                      : displayMessage.senderEmail
                  }
                  subject={subject}
                  bodyPreview={displayMessage.bodyPreview}
                  contactName={
                    matchedContact
                      ? getContactDisplayName(matchedContact)
                      : displayMessage.contactName
                  }
                  contactPhone={
                    matchedContact?.Mobile ||
                    matchedContact?.Phone ||
                    displayMessage.contactPhone ||
                    undefined
                  }
                  role={role}
                  message={displayMessage}
                  contactId={matchedContact?.ContactID ?? displayMessage.contactId}
                  deals={deals}
                  canCreate={canCreateOpportunity}
                  linking={linkingId === thread.conversationId}
                  onCreate={onCreateFromMail}
                  onLink={(opportunityId) =>
                    void attachMail(thread.conversationId, opportunityId)
                  }
                />
              ) : null}
            </li>
          );
        })}
      </ul>
      {linkError ? <p className="mt-2 text-[12px] text-thermal-red">{linkError}</p> : null}
    </div>
  );
}

function MailThreadActions({
  toEmail,
  subject,
  bodyPreview,
  contactName,
  contactPhone,
  role,
  message,
  contactId,
  deals,
  canCreate,
  linking,
  onCreate,
  onLink,
}: {
  toEmail: string;
  subject: string;
  bodyPreview: string | null;
  contactName: string | null;
  contactPhone?: string;
  role: UserRole;
  message: CompanyEmailMessage;
  contactId: string | null;
  deals: PipelineRow[];
  canCreate: boolean;
  linking: boolean;
  onCreate?: (draft: MailOpportunityDraft) => void;
  onLink: (opportunityId: string) => void;
}) {
  const draft =
    canCreate && !message.opportunityId && !message.isInternalOnly
      ? buildMailOpportunityDraft({
          emailId: message.id,
          conversationId: message.conversationId,
          subject,
          bodyPreview,
          contactId,
          contactName,
        })
      : null;
  const existing = draft ? matchingOpportunityForTopic(deals, draft.assetName) : null;
  const impact = draft
    ? mailOpportunityImpact({
        topic: draft.assetName,
        contactName,
        existingDealName: existing?.assetName ?? null,
      })
    : null;

  return (
    <div className="mt-1.5">
      <EmailMessageActions
        compact
        toEmail={toEmail}
        subject={subject}
        bodyPreview={bodyPreview}
        contactId={contactId ?? message.contactId}
        contactName={contactName}
        contactPhone={contactPhone}
        conversationId={message.conversationId}
        opportunityId={message.opportunityId ?? undefined}
        opportunityName={message.opportunityName ?? null}
        projectId={message.projectId ?? undefined}
        projectName={message.projectName ?? null}
        role={role}
        trailing={
          draft ? (
            <button
              type="button"
              disabled={linking || (existing ? false : !onCreate)}
              onClick={() => {
                if (existing) {
                  onLink(existing.id);
                  return;
                }
                onCreate?.(draft);
              }}
              className="inline-flex items-center text-[12px] font-semibold text-upcycle-orange hover:underline disabled:opacity-50"
            >
              {linking
                ? "Linking…"
                : existing
                  ? `Add this mail to ${existing.assetName}`
                  : "Create opportunity from this mail"}
            </button>
          ) : null
        }
      />
      {impact ? <p className="mt-1 text-[12px] leading-relaxed text-carbon-blue/55">{impact}</p> : null}
    </div>
  );
}
