"use client";

import { useState } from "react";
import { formatDate } from "@/lib/regional-format-preference";
import { AUTH_ROLE_HEADER } from "@/lib/api-auth";
import { readableMailText } from "@/lib/mail-preview-text";
import { canOpenStoredMailInOutlook } from "@/lib/commitment-mail-evidence";
import { useAuth } from "@/context/auth-context";
import type { AttentionStoredMail } from "@/types/attention-item";

/**
 * Mail SmartCRM already stored. Readable when the signed-in person does not own the mailbox.
 */
export function StoredMailEvidence({ mail }: { mail: AttentionStoredMail }) {
  const { user } = useAuth();
  const [expanded, setExpanded] = useState(false);
  const [body, setBody] = useState(mail.bodyPreview);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canOpenOutlook = canOpenStoredMailInOutlook(mail, user.email);
  const preview = readableMailText(body || mail.bodyPreview);

  const loadStoredBody = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/emails/${encodeURIComponent(mail.id)}/view?enrich=0`,
        {
          headers: { [AUTH_ROLE_HEADER]: user.role },
          cache: "no-store",
        },
      );
      const payload = (await response.json().catch(() => ({}))) as {
        bodyText?: string | null;
        bodyPreview?: string | null;
        error?: string;
        detail?: string;
      };
      if (!response.ok) {
        throw new Error(payload.detail || payload.error || "Could not load the stored mail");
      }
      const text = (payload.bodyText || payload.bodyPreview || "").trim();
      if (text) setBody(text);
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : "Could not load the stored mail",
      );
    } finally {
      setLoading(false);
    }
  };

  const openStored = async () => {
    if (expanded) {
      setExpanded(false);
      return;
    }
    setExpanded(true);
    if (!preview || preview.length < 80) {
      await loadStoredBody();
    }
  };

  const openInOutlook = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/emails/${encodeURIComponent(mail.id)}/view?enrich=1`,
        {
          headers: { [AUTH_ROLE_HEADER]: user.role },
          cache: "no-store",
        },
      );
      const payload = (await response.json().catch(() => ({}))) as {
        webLink?: string | null;
        error?: string;
        detail?: string;
      };
      if (!response.ok) {
        throw new Error(payload.detail || payload.error || "Could not open Outlook");
      }
      if (payload.webLink) {
        window.open(payload.webLink, "_blank", "noopener,noreferrer");
        return;
      }
      setError("Outlook is not available for this mailbox.");
    } catch (openError) {
      setError(openError instanceof Error ? openError.message : "Could not open Outlook");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="border border-carbon-blue/10 bg-white px-3 py-2.5">
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-carbon-blue/60">
        Stored mail
      </p>
      <p className="mt-1 text-[13px] font-semibold leading-snug text-carbon-blue">
        {mail.subject}
      </p>
      <p className="mt-0.5 text-[12px] text-carbon-blue/65">
        From {mail.senderEmail}
        {mail.recipientEmails[0] ? ` · to ${mail.recipientEmails[0]}` : ""}
        {mail.sentAt ? ` · ${formatDate(new Date(mail.sentAt))}` : ""}
      </p>
      {preview ? (
        <p className="mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-carbon-blue/80">
          {expanded ? preview : preview.length > 220 ? `${preview.slice(0, 220)}…` : preview}
        </p>
      ) : (
        <p className="mt-2 text-[13px] text-carbon-blue/65">
          {loading ? "Loading stored mail…" : "The stored mail has no preview yet."}
        </p>
      )}
      {error ? <p className="mt-1 text-[12px] text-thermal-red">{error}</p> : null}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={loading}
          onClick={() => void openStored()}
          className="inline-flex items-center border border-carbon-blue/15 bg-white px-2.5 py-1 text-[12px] font-semibold text-carbon-blue/75 hover:border-upcycle-orange/40 hover:text-upcycle-orange disabled:opacity-50"
        >
          {expanded ? "Hide stored mail" : "Read stored mail"}
        </button>
        {canOpenOutlook ? (
          <button
            type="button"
            disabled={loading}
            onClick={() => void openInOutlook()}
            className="inline-flex items-center border border-carbon-blue/15 bg-white px-2.5 py-1 text-[12px] font-semibold text-carbon-blue/75 hover:border-upcycle-orange/40 hover:text-upcycle-orange disabled:opacity-50"
          >
            Open in Outlook
          </button>
        ) : (
          <p className="text-[12px] text-carbon-blue/60">
            This copy is stored in SmartCRM
            {mail.mailboxEmail ? ` from ${mail.mailboxEmail}` : ""}.
          </p>
        )}
      </div>
    </div>
  );
}
