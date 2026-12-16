"use client";

/**
 * FS-012 Relationship Intake — Outlook surface.
 * Propose → Yes/No → Confirm → Persist. Never auto-create.
 */

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { OutlookAddOpportunityDialog } from "@/components/m365/outlook-add-opportunity-dialog";
import { OutlookEnrichmentPanel } from "@/components/m365/outlook-enrichment-panel";
import {
  buildSmartCrmUrl,
  ensureOutlookComposeSeed,
  resolveOutlookOpenMessageSeed,
  type OutlookOpenMessageSeed,
} from "@/lib/m365/outlook-context";
import {
  showOutlookImportCompletedBanner,
  showSmartCrmCategoryOnOpenMail,
} from "@/lib/m365/outlook-smartcrm-category";
import {
  resolveDevMessageBody,
  resolveOutlookMessageBody,
} from "@/lib/m365/outlook-message-body";
import { acceptedEnrichmentToContactFields } from "@/lib/m365/signature-intelligence";
import type { SignatureSuggestion } from "@/lib/m365/signature-intelligence";
import type { OutlookAddContactResult } from "@/lib/m365/outlook-sender-types";
import { IndustrySelect } from "@/components/ui/industry-select";
import { ContactRoleSelect } from "@/components/ui/contact-role-select";
import { CompanyCombobox } from "@/components/companies/company-combobox";
import type { CompanyIndustry } from "@/types/company";
import {
  resolveContactListRole,
  suggestContactListRoleFromTitle,
  type ContactListRole,
} from "@/types/contact";
import { contact360Href, companyHref } from "@/types/relationship-navigation";
import {
  COMPANY_TYPE_SELECT_OPTIONS,
  type CompanyType,
} from "@/types/company-type";
import type {
  RelationshipIntakeApproveResult,
  RelationshipIntakeProposal,
} from "@/types/relationship-intake";

type Phase = "loading" | "propose" | "confirm" | "done" | "dismissed" | "error";

export function OutlookNoContactState({
  email,
  displayName,
  onContactCreated,
  variant = "read",
}: {
  email: string;
  displayName?: string | null;
  onContactCreated: () => void;
  /** Compose = unknown To recipient while writing; read = unknown sender. */
  variant?: "read" | "compose";
}) {
  const searchParams = useSearchParams();
  const [phase, setPhase] = useState<Phase>("loading");
  const [error, setError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<RelationshipIntakeProposal | null>(null);
  const [created, setCreated] = useState<RelationshipIntakeApproveResult | null>(null);
  const [opportunityOpen, setOpportunityOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Open mail seed captured at approve — carries the attachment list. */
  const [approvedSeed, setApprovedSeed] = useState<OutlookOpenMessageSeed | null>(null);
  const [attachmentDecision, setAttachmentDecision] = useState<
    "pending" | "filing" | "filed" | "skipped" | "failed"
  >("pending");
  const [attachmentOutcome, setAttachmentOutcome] = useState<string | null>(null);

  const [role, setRole] = useState<ContactListRole | "">("");
  const [industry, setIndustry] = useState<CompanyIndustry | "">("");
  const [companyType, setCompanyType] = useState<CompanyType | "">("");
  const [companyName, setCompanyName] = useState("");
  const [pickedCompanyId, setPickedCompanyId] = useState<string | null>(null);
  const [createNewCompany, setCreateNewCompany] = useState(false);
  const [linkKind, setLinkKind] = useState<"none" | "opportunity" | "project">("none");
  const [selectedLinkId, setSelectedLinkId] = useState("");
  const [enrichmentDismissed, setEnrichmentDismissed] = useState(false);
  const [acceptedSuggestions, setAcceptedSuggestions] = useState<SignatureSuggestion[] | null>(
    null,
  );

  const [prevIntakeKey, setPrevIntakeKey] = useState(`${email}|${displayName ?? ""}`);
  const currentIntakeKey = `${email}|${displayName ?? ""}`;
  if (currentIntakeKey !== prevIntakeKey) {
    setPrevIntakeKey(currentIntakeKey);
    setPhase("loading");
    setError(null);
  }

  useEffect(() => {
    let active = true;

    void (async () => {
      try {
        const devBody = resolveDevMessageBody(searchParams);
        const messageBody = devBody ?? (await resolveOutlookMessageBody());
        const response = await fetch("/api/m365/outlook/relationship-intake", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "propose",
            email,
            displayName: displayName ?? undefined,
            messageBody: messageBody ?? undefined,
          }),
        });

        if (!active) return;

        if (!response.ok) {
          setError("Unable to prepare relationship intake.");
          setPhase("error");
          return;
        }

        const data = (await response.json()) as RelationshipIntakeProposal;
        if (!active) return;
        setProposal(data);
        setCompanyName(data.companyName);
        setPickedCompanyId(data.companyId);
        setCreateNewCompany(!data.companyId && Boolean(data.companyName.trim()));
        const titleHint = data.enrichment.suggestions.find((item) => item.id === "jobTitle")
          ?.value;
        if (titleHint) {
          const matchedRole =
            suggestContactListRoleFromTitle(titleHint) ||
            resolveContactListRole(titleHint);
          if (matchedRole) setRole(matchedRole);
        }
        setPhase("propose");
      } catch {
        if (!active) return;
        setError("Unable to prepare relationship intake.");
        setPhase("error");
      }
    })();

    return () => {
      active = false;
    };
  }, [email, displayName, searchParams]);

  const opportunityEligible =
    created?.relationshipCard?.opportunityEligible === true;

  const showMatchedCompany = Boolean(pickedCompanyId) && !createNewCompany;

  const showEnrichment =
    proposal &&
    phase === "confirm" &&
    !enrichmentDismissed &&
    acceptedSuggestions === null &&
    proposal.enrichment.suggestions.length > 0;

  const applyEnrichmentSuggestions = (suggestions: SignatureSuggestion[]) => {
    setAcceptedSuggestions(suggestions);
    setEnrichmentDismissed(false);
    const fields = acceptedEnrichmentToContactFields(suggestions);
    if (fields.companyName && !pickedCompanyId) {
      setCompanyName(fields.companyName);
    }
    if (fields.jobTitle) {
      const matchedRole =
        suggestContactListRoleFromTitle(fields.jobTitle) ||
        resolveContactListRole(fields.jobTitle);
      if (matchedRole) setRole((current) => current || matchedRole);
    }
  };

  const handleYes = () => {
    setPhase("confirm");
    setError(null);
    if (!pickedCompanyId && companyName.trim()) {
      setCreateNewCompany(true);
    }
    if (proposal?.enrichment.suggestions.length) {
      applyEnrichmentSuggestions(proposal.enrichment.suggestions);
    }
  };

  const handleNo = () => {
    setPhase("dismissed");
  };

  const handleAcceptEnrichment = () => {
    if (!proposal) return;
    applyEnrichmentSuggestions(proposal.enrichment.suggestions);
  };

  const handleCreate = async () => {
    if (!proposal || !role) return;
    if (!showMatchedCompany && !industry) return;
    if (!showMatchedCompany && !companyType) return;
    if (linkKind !== "none" && !selectedLinkId) return;

    setBusy(true);
    setError(null);

    const enrichmentFields = acceptedSuggestions
      ? acceptedEnrichmentToContactFields(acceptedSuggestions)
      : null;

    const seed =
      variant === "compose"
        ? await ensureOutlookComposeSeed({ primaryRecipientEmail: email }).catch(() => null)
        : await resolveOutlookOpenMessageSeed().catch(() => null);

    try {
      const response = await fetch("/api/m365/outlook/relationship-intake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "approve",
          email: proposal.email,
          firstName: proposal.firstName,
          lastName: proposal.lastName,
          companyName: showMatchedCompany
            ? proposal.companyOptions.find((item) => item.id === pickedCompanyId)?.name ??
              companyName
            : companyName,
          role,
          industry: showMatchedCompany ? undefined : industry || undefined,
          companyTypes: showMatchedCompany
            ? undefined
            : companyType
              ? [companyType]
              : undefined,
          matchedCompanyId: showMatchedCompany ? pickedCompanyId ?? undefined : undefined,
          skipAutoCompanyMatch: createNewCompany ? true : undefined,
          enrichment: enrichmentFields
            ? {
                jobTitle: enrichmentFields.jobTitle || undefined,
                mobile: enrichmentFields.mobile || undefined,
                phone: enrichmentFields.phone || undefined,
                companyName: enrichmentFields.companyName || undefined,
                address: enrichmentFields.address || undefined,
                website: enrichmentFields.website || undefined,
              }
            : undefined,
          conversationId: seed?.conversationId ?? undefined,
          opportunityId: linkKind === "opportunity" ? selectedLinkId : undefined,
          projectId: linkKind === "project" ? selectedLinkId : undefined,
          message: seed
            ? {
                externalMessageId: seed.externalMessageId,
                subject: seed.subject,
                senderEmail: seed.senderEmail,
                recipientEmails:
                  seed.recipientEmails && seed.recipientEmails.length > 0
                    ? seed.recipientEmails
                    : variant === "compose"
                      ? [email]
                      : undefined,
                sentAt: seed.sentAt,
                bodyPreview: seed.bodyPreview,
                webLink: seed.webLink,
                isOutbound: variant === "compose" || seed.isOutbound === true,
              }
            : undefined,
        }),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        setError(body?.error ?? "Unable to create in SmartCRM.");
        setBusy(false);
        return;
      }

      const result = (await response.json()) as RelationshipIntakeApproveResult;
      if (result.threadLinked) {
        void showSmartCrmCategoryOnOpenMail();
        void showOutlookImportCompletedBanner(
          result.contactCreated === false
            ? "Mail imported (Outlook → SmartCRM) · contact already existed"
            : "Import completed (Outlook → SmartCRM)",
        );
      }
      // Attachments are a separate decision — the user is told what is attached
      // and chooses to file or skip. Nothing is written to SmartDocs here.
      setApprovedSeed(seed);
      setAttachmentDecision("pending");
      setAttachmentOutcome(null);
      setCreated(result);
      setPhase("done");
      setBusy(false);
    } catch {
      setError("Unable to create in SmartCRM.");
      setBusy(false);
    }
  };

  const pendingAttachments = approvedSeed?.attachments ?? [];
  const attachmentDestination = created
    ? created.linkedOpportunityId
      ? "the linked opportunity"
      : created.linkedProjectId
        ? "the linked project"
        : proposal?.companyName || companyName || "the company"
    : "";

  const fileAttachments = async () => {
    if (!created || !approvedSeed?.externalMessageId?.trim()) return;
    setAttachmentDecision("filing");
    setAttachmentOutcome(null);
    try {
      const response = await fetch("/api/m365/sync-attachments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          emailExternalMessageIds: [approvedSeed.externalMessageId.trim()],
          ...(created.companyId ? { companyId: created.companyId } : {}),
          ...(created.linkedOpportunityId ? { opportunityId: created.linkedOpportunityId } : {}),
          ...(created.linkedProjectId ? { projectId: created.linkedProjectId } : {}),
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        detail?: string;
        code?: string;
        documentsSaved?: number;
        skippedAttachments?: Array<{ name: string; reason: string }>;
      };
      if (!response.ok) {
        if (payload.code === "M365_RECONNECT_REQUIRED" || response.status === 409) {
          throw new Error(
            "Connect Microsoft 365 once (Connect button in this pane), then file attachments again.",
          );
        }
        throw new Error(payload.detail || payload.error || "Could not file attachments.");
      }
      const saved = payload.documentsSaved ?? 0;
      const notFiled = (payload.skippedAttachments ?? []).filter(
        (row) => row.reason !== "inline_image",
      );
      setAttachmentDecision(saved > 0 ? "filed" : "failed");
      setAttachmentOutcome(
        saved > 0
          ? `${saved} attachment${saved === 1 ? "" : "s"} filed into SmartDocs under ${attachmentDestination}.${
              notFiled.length > 0
                ? ` Not filed: ${notFiled.map((row) => row.name).join(", ")}.`
                : ""
            }`
          : `No attachments were filed.${
              notFiled.length > 0
                ? ` ${notFiled.map((row) => `${row.name} (${row.reason})`).join(", ")}.`
                : " The mail may not be imported yet — open the relationship card and use File attachments."
            }`,
      );
    } catch (fileError) {
      setAttachmentDecision("failed");
      setAttachmentOutcome(
        fileError instanceof Error ? fileError.message : "Could not file attachments.",
      );
    }
  };

  return (
    <>
      <div className="flex h-[100dvh] flex-col justify-center bg-white px-6">
        <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-upcycle-orange">
          SmartCRM
        </p>

        {phase === "loading" ? (
          <p className="mt-2 text-[12px] text-carbon-blue/50">
            {variant === "compose"
              ? "Checking SmartCRM for this recipient…"
              : "Checking SmartCRM for this relationship…"}
          </p>
        ) : null}

        {phase === "error" ? (
          <>
            <p className="mt-2 text-sm font-semibold text-carbon-blue">Unable to prepare</p>
            <p className="mt-1 text-[12px] text-carbon-blue/50">{error}</p>
          </>
        ) : null}

        {phase === "propose" && proposal?.resolutionKind === "internal_colleague" ? (
          <>
            <p className="mt-2 text-sm font-semibold text-carbon-blue">Standard Bio colleague</p>
            <p className="mt-1 text-[12px] leading-relaxed text-carbon-blue/50">
              {proposal.decisionQuestion}
            </p>
            <p className="mt-3 text-[13px] font-medium text-carbon-blue">
              {proposal.colleague?.displayName || proposal.displayName || email}
            </p>
            <p className="mt-0.5 text-[11px] text-carbon-blue/60">{proposal.email}</p>
            {proposal.colleague?.knownUser ? (
              <p className="mt-3 text-[12px] text-carbon-blue/70">
                Already a SmartCRM user
                {proposal.colleague.team ? ` · ${proposal.colleague.team}` : ""}
                {proposal.colleague.userId ? ` · ${proposal.colleague.userId}` : ""}
              </p>
            ) : (
              <p className="mt-3 text-[12px] text-carbon-blue/70">
                Not in Users & Access yet.
              </p>
            )}
            <p className="mt-2 text-[11px] leading-relaxed text-carbon-blue/65">
              {proposal.decisionImpact}
            </p>
            <a
              href={buildSmartCrmUrl("/administration/users-access")}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-5 inline-flex w-full items-center justify-center border border-carbon-blue/20 bg-white px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-carbon-blue hover:border-upcycle-orange hover:text-upcycle-orange"
            >
              Open Users & Access
            </a>
            <button
              type="button"
              onClick={onContactCreated}
              className="mt-3 border border-carbon-blue/15 bg-white px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/60"
            >
              Continue in Outlook
            </button>
          </>
        ) : null}

        {phase === "propose" && proposal?.resolutionKind === "contact_exists" ? (
          <>
            <p className="mt-2 text-sm font-semibold text-carbon-blue">Already in SmartCRM</p>
            <p className="mt-1 text-[12px] leading-relaxed text-carbon-blue/50">
              {proposal.decisionQuestion}
            </p>
            <p className="mt-3 text-[13px] font-medium text-carbon-blue">
              {proposal.displayName || email}
            </p>
            <p className="mt-0.5 text-[11px] text-carbon-blue/60">{proposal.email}</p>
            {proposal.companyName ? (
              <p className="mt-2 text-[12px] text-carbon-blue/70">
                Company already in SmartCRM: {proposal.companyName}
              </p>
            ) : null}
            <p className="mt-2 text-[11px] leading-relaxed text-carbon-blue/65">
              {proposal.decisionImpact}
            </p>
            {proposal.existingContact?.status === "active" ? (
              <button
                type="button"
                onClick={onContactCreated}
                className="mt-5 border border-upcycle-orange bg-upcycle-orange px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-white"
              >
                Open relationship card
              </button>
            ) : null}
            {proposal.existingContact ? (
              <a
                href={buildSmartCrmUrl(
                  contact360Href(
                    proposal.existingContact.contactId,
                    proposal.existingContact.companyId || undefined,
                  ),
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 inline-flex w-full items-center justify-center border border-carbon-blue/20 bg-white px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-carbon-blue hover:border-upcycle-orange hover:text-upcycle-orange"
              >
                {proposal.existingContact.status === "active"
                  ? "View contact in SmartCRM"
                  : "Open contact to reactivate"}
              </a>
            ) : null}
          </>
        ) : null}

        {phase === "dismissed" ? (
          <>
            <p className="mt-2 text-sm font-semibold text-carbon-blue">Left unchanged</p>
            <p className="mt-1 text-[12px] leading-relaxed text-carbon-blue/50">
              Nothing was created. You can add this relationship later from Outlook.
            </p>
            <button
              type="button"
              onClick={() => setPhase("propose")}
              className="mt-5 border border-carbon-blue/20 bg-white px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-carbon-blue"
            >
              Review again
            </button>
          </>
        ) : null}

        {phase === "done" && created ? (
          <>
            <div
              role="alert"
              aria-live="polite"
              className="mt-3 border-2 border-emerald-600 bg-emerald-600 px-3 py-2.5 text-white"
            >
              <p className="text-[11px] font-bold uppercase tracking-[0.12em]">
                {created.contactCreated === false
                  ? "✓ Already in SmartCRM — nothing new created"
                  : "✓ Import completed (Outlook → SmartCRM)"}
              </p>
              <p className="mt-1 text-[12px] leading-snug text-white/95">
                {created.contactCreated === false
                  ? created.threadLinked
                    ? "This person was already registered. The existing contact was reused and the mail imported."
                    : "This person was already registered. The existing contact was reused — no duplicate was made."
                  : created.companyCreated
                    ? "Contact, company, and mail imported into SmartCRM."
                    : "Contact linked to the existing company and mail imported into SmartCRM."}
              </p>
            </div>
            <p className="mt-3 text-sm font-semibold text-carbon-blue">
              {created.contactCreated === false ? "Existing contact reused" : "Added to SmartCRM"}
            </p>
            <p className="mt-1 text-[12px] leading-relaxed text-carbon-blue/50">
              {created.contactCreated === false
                ? "SmartCRM already knew this person — open the record to check it is current."
                : created.companyCreated
                  ? "Contact and company created — stay in Outlook, or open SmartCRM."
                  : "Contact linked to the existing company."}
              {created.threadLinked
                ? variant === "compose"
                  ? " This draft was imported into SmartCRM."
                  : " This mail thread was imported into SmartCRM."
                : ""}
            </p>
            {pendingAttachments.length > 0 ? (
              <div
                className="mt-4 border border-carbon-blue/15 bg-carbon-blue/[0.03] px-3 py-2.5"
                aria-live="polite"
              >
                <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/60">
                  {pendingAttachments.length === 1
                    ? "1 attachment in this mail"
                    : `${pendingAttachments.length} attachments in this mail`}
                </p>
                <ul className="mt-1 space-y-0.5">
                  {pendingAttachments.slice(0, 5).map((row) => (
                    <li
                      key={row.name}
                      className="truncate text-[12px] text-carbon-blue/80"
                      title={row.name}
                    >
                      {row.name}
                    </li>
                  ))}
                  {pendingAttachments.length > 5 ? (
                    <li className="text-[11px] text-carbon-blue/50">
                      +{pendingAttachments.length - 5} more
                    </li>
                  ) : null}
                </ul>
                {attachmentDecision === "pending" || attachmentDecision === "filing" ? (
                  <>
                    <p className="mt-2 text-[11px] leading-relaxed text-carbon-blue/65">
                      Store {pendingAttachments.length === 1 ? "it" : "them"} in SmartDocs under{" "}
                      {attachmentDestination}? Not stored until you decide.
                    </p>
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        disabled={attachmentDecision === "filing" || !created.threadLinked}
                        onClick={() => void fileAttachments()}
                        className="flex-1 border border-upcycle-orange bg-upcycle-orange px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-white disabled:opacity-50"
                      >
                        {attachmentDecision === "filing"
                          ? "Storing…"
                          : pendingAttachments.length === 1
                            ? "Store attachment"
                            : "Store attachments"}
                      </button>
                      <button
                        type="button"
                        disabled={attachmentDecision === "filing"}
                        onClick={() => {
                          setAttachmentDecision("skipped");
                          setAttachmentOutcome("Attachments were not stored.");
                        }}
                        className="flex-1 border border-carbon-blue/20 bg-white px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-carbon-blue disabled:opacity-50"
                      >
                        Skip
                      </button>
                    </div>
                    {!created.threadLinked ? (
                      <p className="mt-1.5 text-[11px] text-carbon-blue/55">
                        The mail was not imported, so attachments cannot be filed from here.
                      </p>
                    ) : null}
                  </>
                ) : (
                  <p
                    className={`mt-2 text-[11px] leading-relaxed ${
                      attachmentDecision === "failed" ? "text-red-700" : "text-carbon-blue/65"
                    }`}
                  >
                    {attachmentOutcome}
                  </p>
                )}
              </div>
            ) : null}
            <a
              href={buildSmartCrmUrl(
                contact360Href(created.contactId, created.companyId),
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-5 inline-flex w-full items-center justify-center border border-upcycle-orange bg-upcycle-orange px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-white"
            >
              View contact in SmartCRM
            </a>
            <a
              href={buildSmartCrmUrl(companyHref(created.companyId))}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex w-full items-center justify-center border border-carbon-blue/20 bg-white px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-carbon-blue hover:border-upcycle-orange hover:text-upcycle-orange"
            >
              View company in SmartCRM
            </a>
            <button
              type="button"
              onClick={onContactCreated}
              className="mt-3 border border-carbon-blue/15 bg-white px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/60"
            >
              Continue in Outlook
            </button>
            {opportunityEligible ? (
              <button
                type="button"
                onClick={() => setOpportunityOpen(true)}
                className="mt-3 border border-carbon-blue/20 bg-white px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-carbon-blue hover:border-upcycle-orange hover:text-upcycle-orange"
              >
                Create opportunity
              </button>
            ) : null}
          </>
        ) : null}

        {phase === "propose" &&
        proposal &&
        proposal.resolutionKind !== "internal_colleague" &&
        proposal.resolutionKind !== "contact_exists" ? (
          <>
            <p className="mt-2 text-sm font-semibold text-carbon-blue">
              {proposal.companyResolved ? "Add contact?" : "New relationship"}
            </p>
            {variant === "compose" ? (
              <p className="mt-1 text-[12px] leading-relaxed text-carbon-blue/50">
                This recipient is not in SmartCRM yet. Add them so you can assign this mail.
              </p>
            ) : (
              <p className="mt-1 text-[12px] leading-relaxed text-carbon-blue/50">
                {proposal.decisionQuestion}
              </p>
            )}
            {variant === "compose" ? (
              <p className="mt-2 text-[12px] leading-relaxed text-carbon-blue/50">
                {proposal.decisionQuestion}
              </p>
            ) : null}
            <p className="mt-3 text-[13px] font-medium text-carbon-blue">
              {proposal.displayName || email}
            </p>
            <p className="mt-0.5 text-[11px] text-carbon-blue/60">{proposal.email}</p>
            {proposal.enrichment.suggestions.length > 0 ? (
              <dl className="mt-3 space-y-1 border border-carbon-blue/10 bg-carbon-blue/[0.02] px-3 py-2">
                <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/60">
                  Found in this email
                </p>
                {proposal.enrichment.suggestions.map((item) => (
                  <div key={item.id} className="flex gap-2 text-[12px] text-carbon-blue/75">
                    <dt className="shrink-0 font-semibold text-carbon-blue/65">{item.label}</dt>
                    <dd className="min-w-0 whitespace-pre-wrap break-words">{item.value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            <p className="mt-3 text-[12px] text-carbon-blue/70">
              {proposal.companyResolved
                ? `Company already in SmartCRM: ${proposal.companyName}`
                : proposal.companyName
                  ? `Suggested company: ${proposal.companyName}`
                  : "Company: not yet known"}
            </p>
            <p className="mt-2 text-[11px] leading-relaxed text-carbon-blue/65">
              {proposal.decisionImpact}
            </p>
            <button
              type="button"
              onClick={handleYes}
              className="mt-5 border border-upcycle-orange bg-upcycle-orange px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-white"
            >
              {proposal.companyResolved ? "Yes, add contact" : "Yes — create company & contact"}
            </button>
            <button
              type="button"
              onClick={handleNo}
              className="mt-3 border border-carbon-blue/20 bg-white px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-carbon-blue"
            >
              No — leave unchanged
            </button>
            <a
              href={buildSmartCrmUrl("/companies")}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 text-center text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/65 hover:text-upcycle-orange"
            >
              Open SmartCRM
            </a>
          </>
        ) : null}

        {phase === "confirm" && proposal ? (
          <div className="mt-2 max-h-[78dvh] space-y-3 overflow-y-auto">
            <p className="text-sm font-semibold text-carbon-blue">
              {showMatchedCompany ? "Confirm add contact" : "Confirm create"}
            </p>
            <p className="text-[12px] text-carbon-blue/50">
              {showMatchedCompany
                ? `${proposal.companyName} is already in SmartCRM. Choose a role, then add the contact.`
                : "SmartAssist prepared this draft. Nothing is saved until you create."}
            </p>

            <label className="block">
              <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/60">
                Role
              </span>
              <ContactRoleSelect
                value={role}
                onChange={(value) => setRole(value)}
                allowEmpty
                className="mt-1 w-full border border-carbon-blue/15 bg-white px-3 py-2 text-[13px] text-carbon-blue"
              />
            </label>

            {acceptedSuggestions && acceptedSuggestions.length > 0 ? (
              <div className="border border-carbon-blue/10 bg-carbon-blue/[0.02] px-3 py-2">
                <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/60">
                  Captured from email signature
                </p>
                <ul className="mt-1.5 space-y-1">
                  {acceptedSuggestions.map((item) => (
                    <li
                      key={item.id}
                      className="flex gap-2 text-[12px] text-carbon-blue/75"
                    >
                      <span className="shrink-0 font-semibold text-carbon-blue/65">
                        {item.label}
                      </span>
                      <span className="min-w-0 whitespace-pre-wrap break-words">
                        {item.value}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {showMatchedCompany ? (
              <div>
                <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/60">
                  Link to company
                </span>
                <div className="mt-1 flex items-center justify-between gap-2 border border-carbon-blue/10 bg-carbon-blue/[0.02] px-3 py-2">
                  <p className="text-[13px] font-medium text-carbon-blue">
                    {proposal.companyOptions?.find((item) => item.id === pickedCompanyId)
                      ?.name ?? proposal.companyName}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setPickedCompanyId(null);
                      setCreateNewCompany(false);
                    }}
                    className="shrink-0 border border-carbon-blue/15 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-carbon-blue/60"
                  >
                    Change
                  </button>
                </div>
                <p className="mt-1 text-[11px] text-carbon-blue/65">
                  Existing company — this contact will be added here.
                </p>
              </div>
            ) : (
              <>
                <CompanyCombobox
                  companies={proposal.companyOptions ?? []}
                  selectedCompanyId={pickedCompanyId}
                  draftName={companyName}
                  label="Company"
                  placeholder="Search existing company or type a new name…"
                  onSelectCompany={(company) => {
                    if (!company) {
                      setPickedCompanyId(null);
                      return;
                    }
                    setPickedCompanyId(company.id);
                    setCompanyName(company.name);
                    setCreateNewCompany(false);
                  }}
                  onTypedNameChange={(name) => {
                    const trimmed = name.trim();
                    setCompanyName(name);
                    if (!trimmed) {
                      setCreateNewCompany(false);
                      return;
                    }
                    const exact = (proposal.companyOptions ?? []).some(
                      (item) => item.name.toLowerCase() === trimmed.toLowerCase(),
                    );
                    if (exact) return;
                    setPickedCompanyId(null);
                    setCreateNewCompany(true);
                  }}
                  onCreateNewCompany={(typedName) => {
                    setPickedCompanyId(null);
                    setCompanyName(typedName);
                    setCreateNewCompany(true);
                  }}
                />
                {createNewCompany ? (
                  <p className="-mt-1 text-[11px] text-carbon-blue/65">
                    A new company named “{companyName.trim()}” will be created.
                  </p>
                ) : (
                  <p className="-mt-1 text-[11px] text-carbon-blue/65">
                    Pick the existing company when it is already in SmartCRM.
                  </p>
                )}
                {createNewCompany ? (
                  <>
                    <label className="block">
                      <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/60">
                        Relationship type
                      </span>
                      <select
                        value={companyType}
                        onChange={(event) =>
                          setCompanyType(event.target.value as CompanyType | "")
                        }
                        className="mt-1 w-full border border-carbon-blue/15 bg-white px-3 py-2 text-[13px] text-carbon-blue"
                      >
                        <option value="">What kind of company?…</option>
                        {COMPANY_TYPE_SELECT_OPTIONS.map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block">
                      <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/60">
                        Industry
                      </span>
                      <IndustrySelect
                        value={industry}
                        onChange={(value) => setIndustry(value)}
                        allowEmpty
                        className="mt-1 w-full border border-carbon-blue/15 bg-white px-3 py-2 text-[13px] text-carbon-blue"
                      />
                    </label>
                  </>
                ) : null}
              </>
            )}

            {showMatchedCompany &&
            (proposal.opportunityOptions.length > 0 ||
              proposal.projectOptions.length > 0) ? (
              <div className="space-y-2 border-t border-carbon-blue/8 pt-3">
                <label className="block">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/60">
                    Connect this thread (optional)
                  </span>
                  <select
                    value={
                      linkKind === "none"
                        ? "none"
                        : `${linkKind}:${selectedLinkId || ""}`
                    }
                    onChange={(event) => {
                      const value = event.target.value;
                      if (value === "none") {
                        setLinkKind("none");
                        setSelectedLinkId("");
                        return;
                      }
                      const [kind, ...rest] = value.split(":");
                      const id = rest.join(":");
                      if (kind === "opportunity" || kind === "project") {
                        setLinkKind(kind);
                        setSelectedLinkId(id);
                      }
                    }}
                    className="mt-1 w-full border border-carbon-blue/15 bg-white px-3 py-2 text-[13px] text-carbon-blue"
                  >
                    <option value="none">Do not link yet</option>
                    {proposal.opportunityOptions.length > 0 ? (
                      <optgroup label="Opportunities">
                        {proposal.opportunityOptions.map((option) => (
                          <option
                            key={`opportunity:${option.id}`}
                            value={`opportunity:${option.id}`}
                          >
                            {option.label}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                    {proposal.projectOptions.length > 0 ? (
                      <optgroup label="Projects">
                        {proposal.projectOptions.map((option) => (
                          <option
                            key={`project:${option.id}`}
                            value={`project:${option.id}`}
                          >
                            {option.label}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                  </select>
                </label>
                {proposal.opportunityOptions.length === 0 ? (
                  <p className="text-[11px] text-carbon-blue/65">
                    No open opportunities on this company yet.
                  </p>
                ) : null}
              </div>
            ) : null}

            {showEnrichment ? (
              <OutlookEnrichmentPanel
                suggestions={proposal.enrichment.suggestions}
                onAccept={handleAcceptEnrichment}
                onIgnore={() => setEnrichmentDismissed(true)}
              />
            ) : null}

            {error ? <p className="text-[12px] text-red-600">{error}</p> : null}

            {!showMatchedCompany && createNewCompany && (!industry || !companyType) ? (
              <p className="text-[12px] text-carbon-blue/55">
                Choose relationship type and industry, then create.
              </p>
            ) : null}

            <button
              type="button"
              disabled={
                busy ||
                !role ||
                (!showMatchedCompany &&
                  (!createNewCompany || !industry || !companyType || !companyName.trim()))
              }
              onClick={() => void handleCreate()}
              className="w-full border border-upcycle-orange bg-upcycle-orange px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-white disabled:opacity-40"
            >
              {busy
                ? showMatchedCompany
                  ? "Adding…"
                  : "Creating…"
                : showMatchedCompany
                  ? "Add contact to SmartCRM"
                  : "Create in SmartCRM"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setPhase("propose")}
              className="w-full border border-carbon-blue/15 bg-white px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/60"
            >
              Back
            </button>
          </div>
        ) : null}
      </div>

      {created && opportunityEligible ? (
        <OutlookAddOpportunityDialog
          open={opportunityOpen}
          companyId={created.companyId}
          companyName={created.relationshipCard?.companyName ?? "Company"}
          onClose={() => setOpportunityOpen(false)}
          onCreated={() => {
            setOpportunityOpen(false);
            onContactCreated();
          }}
        />
      ) : null}
    </>
  );
}

/** @deprecated Alias kept for clarity in docs — same component. */
export type OutlookRelationshipIntakeResult = OutlookAddContactResult;
