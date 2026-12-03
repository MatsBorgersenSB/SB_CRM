"use client";

import { useState } from "react";
import { AUTH_ROLE_HEADER } from "@/lib/api-auth";
import { dispatchEmailsRefresh } from "@/lib/mail-creation-helpers";
import type { UserRole } from "@/types/auth";

export type DraftInOutlookRequest = {
  toEmail: string;
  toEmails?: string[];
  ccEmails?: string[];
  subject: string;
  bodyHtml: string;
  opportunityId?: string;
  projectId?: string;
  companyId?: string;
  contactId?: string;
  conversationId?: string;
};

export type DraftApiResponse = {
  success?: boolean;
  mode?: "graph_draft" | "deep_link";
  webLink?: string | null;
  deepLink?: string | null;
  draftId?: string;
  loggedEmailId?: string | null;
  conversationId?: string | null;
  opportunityId?: string | null;
  projectId?: string | null;
  linked?: {
    opportunityId: string | null;
    opportunityName: string | null;
    projectId: string | null;
    projectName: string | null;
    contactId: string | null;
    contacts: Array<{
      id: string;
      name: string;
      companyId: string | null;
      companyName: string | null;
    }>;
    companies: Array<{
      id: string;
      code: string | null;
      name: string;
    }>;
  };
  error?: string;
  detail?: string;
};

function openComposeHref(href: string): void {
  if (href.toLowerCase().startsWith("mailto:")) {
    window.location.href = href;
    return;
  }
  window.open(href, "_blank", "noopener,noreferrer");
}

/**
 * Opens a Graph draft in Outlook compose (editable) or compose deepLink fallback,
 * and automatically logs & stores the mail in SmartCRM on the associated
 * opportunity/project, company(ies), and contact(s).
 */
export async function openOutlookDraft(
  input: DraftInOutlookRequest,
  role: UserRole = "superuser",
): Promise<DraftApiResponse> {
  const response = await fetch("/api/m365/draft", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      [AUTH_ROLE_HEADER]: role,
    },
    body: JSON.stringify({
      toEmail: input.toEmail,
      toEmails: input.toEmails,
      ccEmails: input.ccEmails,
      subject: input.subject,
      bodyHtml: input.bodyHtml,
      opportunityId: input.opportunityId,
      projectId: input.projectId,
      companyId: input.companyId,
      contactId: input.contactId,
      conversationId: input.conversationId,
    }),
  });

  const payload = (await response.json().catch(() => ({}))) as DraftApiResponse;
  if (!response.ok || payload.success === false) {
    throw new Error(payload.detail || payload.error || "Could not open Outlook draft");
  }

  // Notify open email panels (Opportunity, Project, Company, Contact, /mail) to refresh immediately.
  dispatchEmailsRefresh();

  // Prefer deepLink (compose) over legacy Graph read webLink.
  const href = payload.deepLink || payload.webLink;
  if (!href) {
    throw new Error("Draft API returned no webLink or deepLink");
  }

  openComposeHref(href);
  return payload;
}

export function DraftInOutlookButton({
  toEmail,
  toEmails,
  ccEmails,
  subject,
  bodyHtml,
  opportunityId,
  projectId,
  companyId,
  contactId,
  conversationId,
  role = "superuser",
  disabled = false,
  className = "",
  label = "Draft in Outlook",
  onCreated,
}: DraftInOutlookRequest & {
  role?: UserRole;
  disabled?: boolean;
  className?: string;
  label?: string;
  onCreated?: (response: DraftApiResponse) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasRecipient = Boolean(
    toEmail?.trim() || (toEmails && toEmails.some((e) => e.trim())),
  );

  const onClick = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await openOutlookDraft(
        {
          toEmail,
          toEmails,
          ccEmails,
          subject,
          bodyHtml,
          opportunityId,
          projectId,
          companyId,
          contactId,
          conversationId,
        },
        role,
      );
      onCreated?.(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Draft failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="inline-flex flex-col gap-1">
      <button
        type="button"
        disabled={disabled || busy || !hasRecipient}
        onClick={() => void onClick()}
        className={
          className ||
          "border border-upcycle-orange bg-upcycle-orange px-3 py-1.5 text-[12px] font-semibold text-white hover:brightness-105 disabled:opacity-50"
        }
      >
        {busy ? "Opening Outlook…" : label}
      </button>
      {error ? <p className="text-[11px] text-thermal-red">{error}</p> : null}
    </div>
  );
}
