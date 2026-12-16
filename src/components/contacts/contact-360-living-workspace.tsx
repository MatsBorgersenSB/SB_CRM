"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  buildCareerTimeline,
  findDuplicateContacts,
  isTimelineMeaningful,
} from "@/lib/contact-lifecycle-engine";
import { buildContact360Verdict } from "@/lib/contact-360-verdict";
import { AttentionQueueTable } from "@/components/attention/attention-queue-table";
import { Contact360EditPanel } from "@/components/contacts/contact-360-edit-panel";
import { Contact360Header } from "@/components/contacts/contact-360-header";
import { EntityActivityOverview } from "@/components/activities/entity-activity-overview";
import { ContactHistoryPanel } from "@/components/contacts/contact-history-panel";
import { ContactLifecycleActionsBar } from "@/components/contacts/contact-lifecycle-actions-bar";
import { ContactLifecycleInsights } from "@/components/contacts/contact-lifecycle-insights";
import { ContactRecentOutlook } from "@/components/contacts/contact-recent-outlook";
import type { ContactMailWorkLink } from "@/components/contacts/contact-recent-outlook";
import {
  ContactArchiveConfirm,
  ContactLifecycleWizard,
} from "@/components/contacts/contact-lifecycle-wizard";
import { OpportunitiesOverviewTable } from "@/components/opportunity/opportunities-overview-table";
import { ContactOpportunityRolesTable } from "@/components/opportunity/contact-opportunity-roles-table";
import { WorkspaceDocumentsPanel } from "@/components/documents/workspace-documents-panel";
import { CreateMenu } from "@/components/layout/create-menu";
import { useSmartAssistActionHost } from "@/components/smartassist/smartassist-action-host";
import { useAuth } from "@/context/auth-context";
import { workspaceDocumentsContextFromContact } from "@/lib/workspace-documents-data";
import { canDeleteContact } from "@/lib/permissions";
import { transferContactRecord } from "@/lib/sync-company";
import { getContactDisplayName, type BuyingRole, type UpdateContactInput } from "@/types/contact";
import { contact360Href } from "@/types/relationship-navigation";
import { recordWorkspaceVisit } from "@/lib/recent-workspace-visits";
import type { EditableContactField as EditableContactFieldName } from "@/types/contact";
import type { EmploymentStatus } from "@/types/contact-lifecycle";
import {
  formatActivityDateTime,
  getActivitiesForContact,
  partitionEntityActivities,
} from "@/lib/activity-utils";
import type { GlobalContactRecord } from "@/lib/contact-utils";
import type { Activity } from "@/types/activity";
import type { AttentionItem } from "@/types/attention-item";
import type { OutlookEvidenceRecord } from "@/types/outlook-reconciliation";
import type { CommercialPackage } from "@/types/commercial-package";
import type { Company, SharePointPerson } from "@/types/company";
import type { StandardBioUserRecord } from "@/types/user-access";
import type { Contact } from "@/types/contact";
import type { PipelineRow } from "@/types/pipeline";
import type { Project } from "@/types/project";
import type { UserRole } from "@/types/auth";
import { getContactProjectRoles } from "@/lib/project-team-utils";
import { ContactProjectRolesTable } from "@/components/project/contact-project-roles-table";
import { WorkspaceStack } from "@/components/ui/workspace-main";
import { WorkspaceNotice } from "@/components/ui/workspace-feedback";
import { WorkspacePanel } from "@/components/ui/smartcrm-icon";
import type { WorkspaceSectionNavItem } from "@/components/ui/workspace-section-nav";
import { deal360Href, project360Href } from "@/types/relationship-navigation";
import type { CompanyCorrespondenceEvidence } from "@/lib/company-correspondence";

type LifecycleWizardMode = "transfer" | "merge" | "position" | null;

/**
 * Contact 360 — one living page: who, last touch, mail, work, next action.
 */
export function Contact360LivingWorkspace({
  record,
  company,
  pipelines,
  companies,
  activities,
  commercialPackages,
  attentionItems,
  outlookEvidence: _outlookEvidence,
  role,
  lifecycleAction,
  reconcileAction: _reconcileAction,
  onContactFieldCommit: _onContactFieldCommit,
  onContactUpdate,
  onContactDelete,
  onContactArchive,
  onContactTransferred,
  onContactMerged,
  onReconciliationImported: _onReconciliationImported,
  projects,
  onProjectUpdated,
  onPipelineUpdated,
  correspondence = null,
  assignableUsers = [],
  onNavSectionsChange,
}: {
  record: GlobalContactRecord;
  company: Company;
  pipelines: PipelineRow[];
  companies: Company[];
  activities: Activity[];
  commercialPackages: CommercialPackage[];
  attentionItems: AttentionItem[];
  outlookEvidence: OutlookEvidenceRecord[];
  correspondence?: CompanyCorrespondenceEvidence | null;
  onNavSectionsChange?: (sections: WorkspaceSectionNavItem[]) => void;
  role: UserRole;
  lifecycleAction?: string | null;
  reconcileAction?: string | null;
  onContactFieldCommit: (
    contactId: string,
    field: EditableContactFieldName,
    value: string,
  ) => Promise<void>;
  onContactUpdate: (contactId: string, patch: UpdateContactInput) => Promise<void>;
  onContactDelete?: (contactId: string) => Promise<void>;
  onContactArchive: (contactId: string, archived: boolean) => Promise<void>;
  onContactTransferred: (contact: Contact, targetCompanyId: string) => void;
  onContactMerged: (contact: Contact, removedContactId: string) => void;
  onReconciliationImported?: () => void;
  projects: Project[];
  onProjectUpdated?: (project: Project) => void;
  onPipelineUpdated?: (pipeline: PipelineRow) => void;
  assignableUsers?: StandardBioUserRecord[];
}) {
  const { contact, linkedPipelineIds } = record;
  const [documentCount, setDocumentCount] = useState(0);

  useEffect(() => {
    recordWorkspaceVisit({
      kind: "contact",
      id: contact.ContactID,
      label: getContactDisplayName(contact),
      subtitle: company.Title,
      href: contact360Href(contact.ContactID),
    });
  }, [contact, company.Title]);
  // Seed from synced mail so the verdict is honest on first paint; live Outlook refines it.
  const [lastMailAt, setLastMailAt] = useState<string | null>(() => {
    const email = record.contact.Email?.trim().toLowerCase();
    return (email && correspondence?.lastSentByEmail?.[email]) || null;
  });
  const [mailOpportunities, setMailOpportunities] = useState<ContactMailWorkLink[]>([]);
  const [mailProjects, setMailProjects] = useState<ContactMailWorkLink[]>([]);
  const [wizardMode, setWizardMode] = useState<LifecycleWizardMode>(
    lifecycleAction === "transfer" || lifecycleAction === "merge" || lifecycleAction === "position"
      ? lifecycleAction
      : null,
  );
  const [contactEditOpen, setContactEditOpen] = useState(lifecycleAction === "edit");
  const [archiveOpen, setArchiveOpen] = useState(lifecycleAction === "archive");
  const [archiving, setArchiving] = useState(false);
  const [employmentBusy, setEmploymentBusy] = useState(false);
  const [workRevealed, setWorkRevealed] = useState(false);
  const [assignOpportunityRequestId, setAssignOpportunityRequestId] = useState(0);
  const [assignProjectRequestId, setAssignProjectRequestId] = useState(0);
  const [bookMeetingRequestId, setBookMeetingRequestId] = useState(0);
  const [ownerNotice, setOwnerNotice] = useState<string | null>(null);
  const [localActivities, setLocalActivities] = useState(activities);
  const [syncedActivitiesProp, setSyncedActivitiesProp] = useState(activities);
  if (syncedActivitiesProp !== activities) {
    setSyncedActivitiesProp(activities);
    setLocalActivities(activities);
  }

  const { user } = useAuth();
  const { openEmailAssistant, EmailAssistantModal } = useSmartAssistActionHost({
    ownerName: user.displayName,
  });

  const handleActivityAdded = (created?: Activity) => {
    if (!created) return;
    setLocalActivities((curr) =>
      curr.some((item) => item.ActivityID === created.ActivityID)
        ? curr.map((item) => (item.ActivityID === created.ActivityID ? created : item))
        : [created, ...curr],
    );
  };

  const handleActivityUpdated = (updated: Activity) => {
    setLocalActivities((curr) =>
      curr.map((item) => (item.ActivityID === updated.ActivityID ? updated : item)),
    );
  };

  const contactActivities = useMemo(
    () => getActivitiesForContact(localActivities, contact.ContactID, contact),
    [localActivities, contact],
  );

  const activityBuckets = useMemo(
    () => partitionEntityActivities(contactActivities),
    [contactActivities],
  );

  const linkedDeals = useMemo(
    () =>
      linkedPipelineIds
        .map((dealId) => pipelines.find((p) => p.id === dealId))
        .filter((deal): deal is PipelineRow => Boolean(deal)),
    [linkedPipelineIds, pipelines],
  );

  const projectRoles = useMemo(
    () => getContactProjectRoles(contact.ContactID, projects),
    [contact.ContactID, projects],
  );

  const careerTimeline = useMemo(
    () => buildCareerTimeline(contact, company),
    [contact, company],
  );

  const showCareerTimeline = useMemo(
    () => isTimelineMeaningful(contact, careerTimeline),
    [contact, careerTimeline],
  );

  const duplicateCandidates = useMemo(() => {
    const duplicates = findDuplicateContacts(contact, record.companyId, {
      companies,
      pipelines,
      activities,
    });
    return duplicates.map((row) => ({
      contactId: row.contact.ContactID,
      label: `${getContactDisplayName(row.contact)} · ${row.companyName} (${row.reason})`,
    }));
  }, [contact, record.companyId, companies, pipelines, activities]);

  const rosterProjectIds = useMemo(
    () => new Set(projectRoles.map((row) => row.projectId)),
    [projectRoles],
  );
  const rosterDealIds = useMemo(
    () => new Set(linkedDeals.map((deal) => deal.id)),
    [linkedDeals],
  );

  const mailProjectsNotOnRoster = mailProjects.filter((row) => !rosterProjectIds.has(row.id));
  const mailDealsNotOnRoster = mailOpportunities.filter((row) => !rosterDealIds.has(row.id));

  const verdict = useMemo(
    () => {
      const next = activityBuckets.nextUpcoming;
      const nextMeetingLabel = next
        ? `${next.Subject || next.ActivityType} (${formatActivityDateTime(next.ActivityDate, next.ActivityEndDate)})`
        : null;
      return buildContact360Verdict({
        firstName: contact.FirstName || getContactDisplayName(contact).split(" ")[0] || "",
        buyingRole: contact.buyingRole,
        engagementCadence: contact.engagementCadence,
        lastActivityAt: activityBuckets.completed[0]?.ActivityDate ?? contactActivities[0]?.ActivityDate ?? null,
        lastMailAt,
        onOpportunity: linkedDeals.length > 0,
        onProject: projectRoles.length > 0,
        mailProjectNotOnRoster: mailProjectsNotOnRoster[0]?.name ?? null,
        mailOpportunityNotOnRoster: mailDealsNotOnRoster[0]?.name ?? null,
        nextMeetingLabel,
        openTaskCount: activityBuckets.openTasks.length,
      });
    },
    [
      contact,
      contactActivities,
      activityBuckets,
      lastMailAt,
      linkedDeals.length,
      projectRoles.length,
      mailProjectsNotOnRoster,
      mailDealsNotOnRoster,
    ],
  );

  const canManage = canDeleteContact(role);

  useEffect(() => {
    const scrollToHash = () => {
      const id = window.location.hash.replace(/^#/, "");
      if (!id) return;
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    window.requestAnimationFrame(scrollToHash);
    window.addEventListener("hashchange", scrollToHash);
    return () => window.removeEventListener("hashchange", scrollToHash);
  }, [contact.ContactID]);

  const handleEmploymentStatusChange = async (status: EmploymentStatus) => {
    setEmploymentBusy(true);
    try {
      const patch: UpdateContactInput = {
        EmploymentStatus: status,
        IsSuspicious: status === "Suspicious",
      };
      if (status === "Former Employee" || status === "Left Company" || status === "Retired") {
        patch.IsArchived = contact.IsArchived ?? false;
      }
      await onContactUpdate(contact.ContactID, patch);
    } finally {
      setEmploymentBusy(false);
    }
  };

  const handleArchiveConfirm = async () => {
    setArchiving(true);
    try {
      await onContactArchive(contact.ContactID, !contact.IsArchived);
      setArchiveOpen(false);
    } finally {
      setArchiving(false);
    }
  };

  const toggleContactEdit = () => {
    setContactEditOpen((open) => !open);
  };

  const handleCompanyChange = async (_contactId: string, targetCompanyId: string) => {
    const result = await transferContactRecord(contact.ContactID, { targetCompanyId });
    if (!result.contact) {
      throw new Error("Company change did not complete.");
    }
    onContactTransferred(result.contact, targetCompanyId);
  };

  const contactTools = (
    <ContactLifecycleActionsBar
      contact={contact}
      role={role}
      editing={contactEditOpen}
      onWizardOpen={setWizardMode}
      onArchiveOpen={() => setArchiveOpen(true)}
      onEditOpen={toggleContactEdit}
      employmentBusy={employmentBusy}
      onEmploymentStatusChange={(status) => void handleEmploymentStatusChange(status)}
    />
  );

  const displayName = getContactDisplayName(contact);

  const handleConnectOpportunity = () => {
    setWorkRevealed(true);
    setAssignOpportunityRequestId((value) => value + 1);
    requestAnimationFrame(() => {
      document.getElementById("opportunities")?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    });
  };

  const handleConnectProject = () => {
    setWorkRevealed(true);
    setAssignProjectRequestId((value) => value + 1);
    requestAnimationFrame(() => {
      document.getElementById("projects")?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    });
  };

  // Opportunities / Projects fold into one line until there is something to show or add.
  const workEmpty = linkedDeals.length === 0 && projectRoles.length === 0;
  const showWorkPanels = !workEmpty || workRevealed;

  // Contact-level attention is the verdict reworded (silent / cooling). Only show what it adds.
  const extraAttentionItems = attentionItems.filter(
    (item) => item.ruleId !== "no_activity" && item.ruleId !== "no_recent_contact",
  );

  const navSections = useMemo<WorkspaceSectionNavItem[]>(() => {
    const items: WorkspaceSectionNavItem[] = [
      { id: "activities", label: "Tasks", shortcut: "T" },
      { id: "outlook", label: "Outlook", shortcut: "O" },
    ];
    if (showWorkPanels || linkedDeals.length > 0) {
      items.push({
        id: "opportunities",
        label: "Opportunities",
        count: linkedDeals.length,
        shortcut: "U",
      });
    }
    if (showWorkPanels || projectRoles.length > 0) {
      items.push({
        id: "projects",
        label: "Projects",
        count: projectRoles.length,
        shortcut: "R",
      });
    }
    if (extraAttentionItems.length > 0) {
      items.push({
        id: "attention",
        label: "Attention",
        count: extraAttentionItems.length,
        dot: true,
        shortcut: "A",
      });
    }
    items.push({
      id: "documents",
      label: "Documents",
      count: documentCount,
      shortcut: "D",
    });
    if (showCareerTimeline) {
      items.push({ id: "history", label: "History", shortcut: "H" });
    }
    return items;
  }, [
    showWorkPanels,
    linkedDeals.length,
    projectRoles.length,
    extraAttentionItems.length,
    documentCount,
    showCareerTimeline,
  ]);

  useEffect(() => {
    onNavSectionsChange?.(navSections);
  }, [navSections, onNavSectionsChange]);

  return (
    <WorkspaceStack>
      {ownerNotice ? (
        <WorkspaceNotice tone="info" onDismiss={() => setOwnerNotice(null)}>
          {ownerNotice}
        </WorkspaceNotice>
      ) : null}
      {contactEditOpen ? (
        <div>
          <div className="mb-3 flex justify-end">{contactTools}</div>
          <Contact360EditPanel
            key={record.contact.ContactID}
            record={record}
            companies={companies}
            canDelete={canManage}
            onCancel={() => setContactEditOpen(false)}
            onContactUpdate={onContactUpdate}
            onContactDelete={onContactDelete}
            onCompanyChange={handleCompanyChange}
          />
        </div>
      ) : (
        <Contact360Header
          contact={contact}
          companyId={record.companyId}
          companyName={record.companyName}
          companies={companies}
          assignableUsers={assignableUsers}
          role={role}
          trailing={contactTools}
          verdict={verdict}
          linkedDeals={linkedDeals}
          projectRoles={projectRoles}
          onConnectOpportunity={handleConnectOpportunity}
          onConnectProject={handleConnectProject}
          onBookMeeting={() => setBookMeetingRequestId((v) => v + 1)}
          onBuyingRoleChange={(next) =>
            onContactUpdate(contact.ContactID, { buyingRole: (next ?? "") as BuyingRole })
          }
          onOwnerChange={async (owner: SharePointPerson) => {
            await onContactUpdate(contact.ContactID, { ContactOwner: owner });
            setOwnerNotice(
              `Responsibility for ${getContactDisplayName(contact)} assigned to ${owner.Title} — they have been informed.`,
            );
            if (typeof window !== "undefined") {
              window.dispatchEvent(new CustomEvent("smartcrm:notifications-refresh"));
            }
          }}
        />
      )}

      {contact.IsArchived ? (
        <p className="border border-carbon-blue/10 bg-carbon-blue/[0.03] px-3 py-2 text-[12px] text-carbon-blue/55">
          Archived — history preserved, hidden from default lists.
        </p>
      ) : null}

      <div className="flex justify-end">
        <CreateMenu
          variant="header"
          activityPreset={{
            Company: record.companyId ? { CompanyID: record.companyId } : null,
            Contact: { ContactID: contact.ContactID },
          }}
          companies={companies}
          pipelines={pipelines}
          mailTo={contact.Email?.trim() || undefined}
          meetingSubject={record.companyName || displayName}
          onActivityCreated={handleActivityAdded}
        />
      </div>

      <EntityActivityOverview
        scope="contact"
        companyId={record.companyId}
        companyName={record.companyName}
        companyDomain={company.Domain}
        contactId={contact.ContactID}
        contactName={displayName}
        matchEmails={contact.Email?.trim() ? [contact.Email.trim()] : []}
        activities={contactActivities}
        companies={companies}
        pipelines={pipelines}
        assignableUsers={assignableUsers}
        onActivityAdded={handleActivityAdded}
        onActivityUpdated={handleActivityUpdated}
        bookMeetingRequestId={bookMeetingRequestId}
      />

      <WorkspacePanel title="Recent Outlook" id="outlook" icon="email">
        <ContactLifecycleInsights
          contact={contact}
          companyId={record.companyId}
          companyName={record.companyName}
          companies={companies}
          pipelines={pipelines}
          activities={activities}
          showBanner={false}
        />
        <ContactRecentOutlook
          contactId={contact.ContactID}
          contactEmail={contact.Email || undefined}
          contactName={displayName}
          contactPhone={contact.Mobile || contact.Phone || undefined}
          role={role}
          onLatestMailAt={setLastMailAt}
          onLinkedWork={(links) => {
            setMailOpportunities(links.opportunities);
            setMailProjects(links.projects);
          }}
        />
      </WorkspacePanel>

      {mailProjectsNotOnRoster.length > 0 || mailDealsNotOnRoster.length > 0 ? (
        <p className="border border-upcycle-orange/25 bg-upcycle-orange/[0.06] px-4 py-3 text-[13px] leading-relaxed text-carbon-blue">
          Mail is tagged
          {mailProjectsNotOnRoster.length > 0 ? (
            <>
              {" "}
              to project{" "}
              <Link
                href={project360Href(mailProjectsNotOnRoster[0]!.id)}
                className="font-medium text-upcycle-orange hover:underline"
              >
                {mailProjectsNotOnRoster[0]!.name}
              </Link>
            </>
          ) : null}
          {mailDealsNotOnRoster.length > 0 ? (
            <>
              {mailProjectsNotOnRoster.length > 0 ? " and" : ""} to opportunity{" "}
              <Link
                href={deal360Href(mailDealsNotOnRoster[0]!.id)}
                className="font-medium text-upcycle-orange hover:underline"
              >
                {mailDealsNotOnRoster[0]!.name}
              </Link>
            </>
          ) : null}
          , but {displayName} is not on that roster yet. Add them below if that is the work.
        </p>
      ) : null}

      {showWorkPanels ? (
        <>
          <WorkspacePanel title="Opportunities" id="opportunities" count={linkedDeals.length}>
            <div className="space-y-4">
              <ContactOpportunityRolesTable
                contact={contact}
                company={company}
                pipelines={pipelines}
                role={role}
                onPipelineUpdated={onPipelineUpdated}
                assignRequestId={assignOpportunityRequestId}
              />
              {linkedDeals.length > 0 ? (
                <OpportunitiesOverviewTable
                  deals={linkedDeals}
                  commercialPackages={commercialPackages}
                />
              ) : null}
            </div>
          </WorkspacePanel>

          <WorkspacePanel title="Projects" id="projects" count={projectRoles.length}>
            <ContactProjectRolesTable
              roles={projectRoles}
              contact={contact}
              company={company}
              companies={companies}
              projects={projects}
              role={role}
              onProjectUpdated={onProjectUpdated}
              assignRequestId={assignProjectRequestId}
            />
          </WorkspacePanel>
        </>
      ) : (
        <p id="opportunities" className="px-1 text-[13px] text-carbon-blue/50">
          {displayName} is not on any opportunity or project yet.{" "}
          <button
            type="button"
            onClick={handleConnectOpportunity}
            className="font-semibold text-upcycle-orange hover:underline"
          >
            Add to opportunity
          </button>
          {" · "}
          <button
            type="button"
            onClick={handleConnectProject}
            className="font-semibold text-upcycle-orange hover:underline"
          >
            Add to project
          </button>
        </p>
      )}

      {extraAttentionItems.length > 0 ? (
        <WorkspacePanel title="Attention" id="attention" count={extraAttentionItems.length}>
          <AttentionQueueTable
            items={extraAttentionItems}
            emptyMessage="No open attention — this relationship is on track."
            onDraftEmail={openEmailAssistant}
          />
        </WorkspacePanel>
      ) : null}

      <WorkspacePanel
        title="Documents"
        id="documents"
        count={documentCount}
        collapsible
        defaultCollapsed
        collapseStorageKey={`contact-${contact.ContactID}-documents`}
        headerTrailing={
          <span className="text-[11px] font-medium text-carbon-blue/50">
            Company knowledge · {company.Title}
          </span>
        }
      >
        <WorkspaceDocumentsPanel
          context={workspaceDocumentsContextFromContact(
            contact.ContactID,
            displayName,
            company,
            linkedPipelineIds.length > 0 ? linkedPipelineIds : company.pipelineIds,
          )}
          pipelines={pipelines}
          companies={companies}
          activities={activities}
          onDocumentCountChange={setDocumentCount}
        />
      </WorkspacePanel>

      {showCareerTimeline ? (
        <WorkspacePanel
          title="History"
          id="history"
          collapsible
          defaultCollapsed
          collapseStorageKey={`contact-${contact.ContactID}-history`}
        >
          <ContactHistoryPanel
            contact={contact}
            careerEntries={careerTimeline}
            transfers={contact.CompanyTransfers ?? []}
            activities={contactActivities}
            showCareerTimeline={showCareerTimeline}
          />
        </WorkspacePanel>
      ) : null}

      <ContactLifecycleWizard
        open={wizardMode !== null}
        mode={wizardMode === "merge" ? "merge" : wizardMode === "position" ? "position" : "transfer"}
        contact={contact}
        companyId={record.companyId}
        companies={companies}
        duplicateCandidates={duplicateCandidates}
        onClose={() => setWizardMode(null)}
        onTransferCompleted={(updated, targetCompanyId) => {
          onContactTransferred(updated, targetCompanyId);
          setWizardMode(null);
        }}
        onMergeCompleted={(updated, removedContactId) => {
          onContactMerged(updated, removedContactId);
          setWizardMode(null);
        }}
        onPositionCompleted={() => setWizardMode(null)}
        onContactUpdate={onContactUpdate}
      />

      {archiveOpen ? (
        <ContactArchiveConfirm
          open={archiveOpen}
          contactName={displayName}
          archived={!contact.IsArchived}
          onConfirm={() => void handleArchiveConfirm()}
          onCancel={() => setArchiveOpen(false)}
          loading={archiving}
        />
      ) : null}

      {EmailAssistantModal}
    </WorkspaceStack>
  );
}
