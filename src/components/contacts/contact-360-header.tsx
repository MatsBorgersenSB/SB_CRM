"use client";

import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { CalendarPlus, Mail, Sparkles } from "lucide-react";
import type { BuyingRole, Contact } from "@/types/contact";
import { getContactDisplayName, isBuyingRoleUnknown } from "@/types/contact";
import {
  CompanyLink,
  DealLink,
  EmailActionMenu,
  PhoneActionMenu,
  ProjectLink,
} from "@/components/relationship/relationship-links";
import { BuyingRoleSelect } from "@/components/contacts/contact-form-fields";
import { FormerEmployeeBadge } from "@/components/contacts/former-employee-badge";
import { CompanyOwnerSelect } from "@/components/companies/company-owner-select";
import { ActionableField, IconLabel, SmartCRMIcon } from "@/components/ui/smartcrm-icon";
import { isFormerEmployeeContact } from "@/lib/contact-lifecycle-engine";
import type { PipelineRow } from "@/types/pipeline";
import { opportunityPublicCode } from "@/types/pipeline";
import type { ContactProjectRole } from "@/lib/project-team-utils";
import { outlookMeetingComposeHref } from "@/lib/compose-actions";
import { MailComposeModal } from "@/components/emails/mail-compose-modal";
import { useUniversalSearchOptional } from "@/context/universal-search-context";
import { formatAccountOwnerDisplay, hasContactOwner } from "@/lib/company-owner";
import { canReassignContactOwner } from "@/lib/permissions";
import type { Contact360Verdict } from "@/lib/contact-360-verdict";
import type { UserRole } from "@/types/auth";
import type { Company, SharePointPerson } from "@/types/company";
import type { StandardBioUserRecord } from "@/types/user-access";

function localTimeString(timezone: string | undefined, now: Date): string | null {
  if (!timezone?.trim()) return null;
  try {
    return new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      weekday: "short",
      day: "2-digit",
      month: "short",
      timeZone: timezone,
    }).format(now);
  } catch {
    return null;
  }
}

const ACTION_PRIMARY =
  "inline-flex shrink-0 items-center gap-1.5 border border-upcycle-orange/30 bg-upcycle-orange px-3 py-1.5 text-[12px] font-semibold text-white transition-colors hover:bg-upcycle-orange/90";
const ACTION_SECONDARY =
  "inline-flex shrink-0 items-center gap-1.5 border border-carbon-blue/15 bg-white px-3 py-1.5 text-[12px] font-semibold text-carbon-blue transition-colors hover:border-upcycle-orange hover:text-upcycle-orange";

/**
 * Contact 360 hero — who, what matters, what next.
 * Last touch lives in the verdict, employment controls in the "···" menu (with a hero
 * badge when marked Former Employee), and buying role is a selector.
 */
export function Contact360Header({
  contact,
  companyId,
  companyName,
  companies = [],
  assignableUsers = [],
  role,
  trailing,
  verdict,
  onBuyingRoleChange,
  onOwnerChange,
  linkedDeals = [],
  projectRoles = [],
  onConnectOpportunity,
  onConnectProject,
  onBookMeeting,
}: {
  contact: Contact;
  companyId: string;
  companyName: string;
  companies?: Company[];
  assignableUsers?: StandardBioUserRecord[];
  role?: UserRole;
  trailing?: ReactNode;
  verdict?: Contact360Verdict;
  /** Persist a buying-role decision; absent → read-only chip. */
  onBuyingRoleChange?: (role: BuyingRole | undefined) => Promise<void>;
  onOwnerChange?: (owner: SharePointPerson) => Promise<void>;
  linkedDeals?: PipelineRow[];
  projectRoles?: ContactProjectRole[];
  onConnectOpportunity?: () => void;
  onConnectProject?: () => void;
  /** Opens SmartCRM's in-app meeting scheduler (creates Activity + Outlook/Teams invite). */
  onBookMeeting?: () => void;
}) {
  const displayName = getContactDisplayName(contact);
  const position = contact.JobTitle || contact.Role || "—";
  const phone = contact.Mobile || contact.Phone;
  const [clockNow, setClockNow] = useState(() => new Date());
  const [buyingRoleBusy, setBuyingRoleBusy] = useState(false);
  const [ownerBusy, setOwnerBusy] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const buyingRoleUnknown = isBuyingRoleUnknown(contact.buyingRole);
  const ownerAssigned = hasContactOwner(contact);
  const ownerLabel = formatAccountOwnerDisplay(contact.ContactOwner);
  const canEditOwner = Boolean(role && onOwnerChange && canReassignContactOwner(role));

  useEffect(() => {
    const timer = setInterval(() => setClockNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const localTime = localTimeString(contact.timezone, clockNow);
  const search = useUniversalSearchOptional();
  const email = contact.Email?.trim() ?? "";
  const firstName = contact.FirstName?.trim() || displayName.split(" ")[0] || displayName;
  const meetingSubject = `${companyName} × Standard Bio`;
  const formerEmployee = isFormerEmployeeContact(contact);

  return (
    <div className="border border-carbon-blue/10 bg-white p-4">
      <div className="min-w-0">
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-3 md:flex-row md:items-start md:gap-8">
            <div className={`min-w-0 ${formerEmployee ? "md:max-w-xl md:flex-1" : "flex-1"}`}>
              <h1 className="flex min-w-0 items-center gap-2.5 text-2xl font-semibold tracking-tight text-carbon-blue xl:text-[1.85rem]">
                <SmartCRMIcon name="contact" size="lg" label="Contact" />
                <span className="truncate">{displayName}</span>
                {contact.IsArchived ? (
                  <span className="shrink-0 border border-carbon-blue/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-carbon-blue/65">
                    Archived
                  </span>
                ) : null}
              </h1>

              <p className="mt-2 text-sm text-carbon-blue/65">{position}</p>

              <p className="mt-1.5 text-sm text-carbon-blue/60">
                <CompanyLink companyId={companyId} className="font-medium hover:text-upcycle-orange">
                  {companyName}
                </CompanyLink>
              </p>

              <div className="mt-3 flex flex-col gap-1.5 text-[13px] text-carbon-blue/65">
                {contact.Email ? (
                  <ActionableField icon="email">
                    <EmailActionMenu
                      email={contact.Email}
                      contactId={contact.ContactID}
                      companyId={companyId}
                    />
                  </ActionableField>
                ) : (
                  <p className="text-carbon-blue/65">No email on file</p>
                )}
                {phone ? (
                  <ActionableField icon="phone">
                    <PhoneActionMenu phone={phone} />
                  </ActionableField>
                ) : (
                  <p className="text-carbon-blue/65">No phone on file</p>
                )}
              </div>
            </div>

            {formerEmployee ? (
              <div className="shrink-0 md:self-center">
                <FormerEmployeeBadge companyName={companyName} />
              </div>
            ) : null}
          </div>
          {trailing ? <div className="shrink-0 pt-1">{trailing}</div> : null}
        </div>

        {verdict ? (
          <div className="mt-3 max-w-xl">
            <p className="text-[15px] leading-snug text-carbon-blue">{verdict.summary}</p>
            <p className="mt-1 text-[13px] leading-snug text-carbon-blue/70">
              <span className="font-medium text-upcycle-orange">Next </span>
              {verdict.nextAction}
            </p>
          </div>
        ) : null}

        {/* What you can do right now — one row, no hunting. */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {email ? (
            <button
              type="button"
              onClick={() => setComposeOpen(true)}
              className={ACTION_PRIMARY}
            >
              <Mail className="size-3.5" strokeWidth={2} aria-hidden />
              Email {firstName}
            </button>
          ) : (
            <span className={`${ACTION_SECONDARY} cursor-not-allowed opacity-50`} title="No email on file">
              <Mail className="size-3.5" strokeWidth={2} aria-hidden />
              Email {firstName}
            </span>
          )}
          {onBookMeeting ? (
            <button
              type="button"
              onClick={onBookMeeting}
              className={ACTION_SECONDARY}
            >
              <CalendarPlus className="size-3.5" strokeWidth={2} aria-hidden />
              Book meeting
            </button>
          ) : email ? (
            <a
              href={outlookMeetingComposeHref(email, meetingSubject)}
              target="_blank"
              rel="noreferrer"
              className={ACTION_SECONDARY}
            >
              <CalendarPlus className="size-3.5" strokeWidth={2} aria-hidden />
              Book meeting
            </a>
          ) : (
            <span className={`${ACTION_SECONDARY} cursor-not-allowed opacity-50`} title="No email on file">
              <CalendarPlus className="size-3.5" strokeWidth={2} aria-hidden />
              Book meeting
            </span>
          )}
          {search ? (
            <button
              type="button"
              onClick={() =>
                search.openSearch({ mode: "ask", query: `What do we know about ${companyName}?` })
              }
              className={ACTION_SECONDARY}
            >
              <Sparkles className="size-3.5" strokeWidth={2} aria-hidden />
              Ask SmartAssist
            </button>
          ) : null}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {/* Buying role — a decision the user can make here in two seconds. */}
          <label className="inline-flex items-center gap-2 text-[12px] font-medium text-carbon-blue/70">
            <span className={buyingRoleUnknown ? "text-upcycle-orange" : undefined}>
              {buyingRoleUnknown
                ? `Is ${firstName} a decision maker at ${companyName}?`
                : "Buying role"}
            </span>
            {onBuyingRoleChange ? (
              <BuyingRoleSelect
                value={contact.buyingRole}
                disabled={buyingRoleBusy}
                onChange={(next) => {
                  setBuyingRoleBusy(true);
                  void onBuyingRoleChange(next as BuyingRole | undefined).finally(() =>
                    setBuyingRoleBusy(false),
                  );
                }}
                className={`border bg-white px-2 py-1 text-[12px] font-medium outline-none focus:border-upcycle-orange focus:ring-1 focus:ring-upcycle-orange/40 ${
                  buyingRoleUnknown
                    ? "border-upcycle-orange/40 text-upcycle-orange"
                    : "border-carbon-blue/15 text-carbon-blue"
                }`}
              />
            ) : (
              <span className="border border-carbon-blue/12 bg-carbon-blue/[0.03] px-2.5 py-1">
                {contact.buyingRole ?? "Unknown"}
              </span>
            )}
          </label>
          {canEditOwner ? (
            <span
              className={`inline-flex min-w-0 items-center gap-1.5 text-[12px] font-medium ${
                ownerAssigned ? "text-carbon-blue/70" : "text-thermal-red"
              }`}
            >
              <span>Owner</span>
              <CompanyOwnerSelect
                appearance="inline"
                label="Contact owner"
                companies={companies}
                assignableUsers={assignableUsers}
                extraUsers={contact.ContactOwner ? [contact.ContactOwner] : []}
                value={ownerAssigned ? contact.ContactOwner ?? null : null}
                disabled={ownerBusy}
                onChange={(owner) => {
                  setOwnerBusy(true);
                  void onOwnerChange?.(owner).finally(() => setOwnerBusy(false));
                }}
              />
            </span>
          ) : (
            <span
              className={`border border-carbon-blue/12 bg-carbon-blue/[0.03] px-2.5 py-1 text-[12px] font-medium ${
                ownerAssigned ? "text-carbon-blue/70" : "text-thermal-red"
              }`}
            >
              {ownerAssigned ? `Owner ${ownerLabel}` : "Owner unassigned"}
            </span>
          )}
          {localTime ? (
            <span className="border border-carbon-blue/12 bg-carbon-blue/[0.03] px-2.5 py-1 text-[12px] font-medium text-carbon-blue/70">
              Local time {localTime}
            </span>
          ) : null}
        </div>

        <div className="mt-3 grid gap-2 border-t border-carbon-blue/8 pt-3 text-[13px] sm:grid-cols-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <IconLabel
              icon="opportunity"
              iconSize="xs"
              className="text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/60"
            >
              Opportunities:
            </IconLabel>
            {linkedDeals.length === 0 ? (
              <span className="text-carbon-blue/50">None linked</span>
            ) : (
              linkedDeals.map((deal) => (
                <DealLink
                  key={deal.id}
                  dealId={deal.id}
                  showIcon={false}
                  className="inline-flex items-center gap-1 border border-carbon-blue/12 bg-carbon-blue/[0.03] px-2 py-0.5 text-[12px] font-semibold text-carbon-blue hover:border-upcycle-orange/35 hover:text-upcycle-orange"
                >
                  <span>{deal.assetName}</span>
                  <span className="font-mono text-[10px] text-carbon-blue/55">
                    {opportunityPublicCode(deal)}
                  </span>
                </DealLink>
              ))
            )}
            {onConnectOpportunity ? (
              <button
                type="button"
                onClick={onConnectOpportunity}
                className="inline-flex items-center gap-1 border border-upcycle-orange/30 bg-upcycle-orange/[0.06] px-2 py-0.5 text-[11px] font-semibold text-upcycle-orange transition-colors hover:bg-upcycle-orange/15"
              >
                + Add to opportunity
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <IconLabel
              icon="project"
              iconSize="xs"
              className="text-[11px] font-semibold uppercase tracking-wider text-carbon-blue/60"
            >
              Projects:
            </IconLabel>
            {projectRoles.length === 0 ? (
              <span className="text-carbon-blue/50">None linked</span>
            ) : (
              projectRoles.map((entry) => (
                <ProjectLink
                  key={`${entry.projectId}-${entry.projectRole}`}
                  projectId={entry.projectId}
                  showIcon={false}
                  className="inline-flex items-center gap-1 border border-carbon-blue/12 bg-carbon-blue/[0.03] px-2 py-0.5 text-[12px] font-semibold text-carbon-blue hover:border-upcycle-orange/35 hover:text-upcycle-orange"
                >
                  <span>{entry.projectName}</span>
                  <span className="text-[11px] font-normal text-carbon-blue/55">
                    · {entry.projectRole}
                  </span>
                </ProjectLink>
              ))
            )}
            {onConnectProject ? (
              <button
                type="button"
                onClick={onConnectProject}
                className="inline-flex items-center gap-1 border border-upcycle-orange/30 bg-upcycle-orange/[0.06] px-2 py-0.5 text-[11px] font-semibold text-upcycle-orange transition-colors hover:bg-upcycle-orange/15"
              >
                + Add to project
              </button>
            ) : null}
          </div>
        </div>
      </div>
      <MailComposeModal
        open={composeOpen}
        onClose={() => setComposeOpen(false)}
        preset={{
          toEmail: email,
          contactId: contact.ContactID,
          companyId,
          opportunityId: linkedDeals.length === 1 ? linkedDeals[0]!.id : null,
          projectId:
            linkedDeals.length === 0 && projectRoles.length === 1
              ? projectRoles[0]!.projectId
              : null,
        }}
        role={role ?? "superuser"}
      />
    </div>
  );
}
