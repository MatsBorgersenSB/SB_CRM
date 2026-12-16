"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useWhenChanged } from "@/hooks/use-when-changed";
import { useRouter, useSearchParams } from "next/navigation";
import {
  buildCompanyHeroIdentity,
  companyHeroQuickEditToPatch,
  companyWebsiteHref,
} from "@/lib/company-identity";
import { getActivitiesForCompany, getActivitiesForDeal } from "@/lib/activity-utils";
import {
  pickPendingCommitment,
  toPendingCommitmentView,
} from "@/lib/complete-commitment";
import { CompanyWorkspaceHeader } from "@/components/company-360/company-workspace-header";
import {
  Company360ActionsBar,
  type Company360ActiveTool,
} from "@/components/company-360/company-360-actions-bar";
import { CompanyInlineEditPanel } from "@/components/company-360/company-inline-edit-panel";
import { QuickImportPanel } from "@/components/companies/quick-import-panel";
import { WebsiteDiscoveryPanel } from "@/components/companies/website-discovery-panel";
import { AttentionQueueTable } from "@/components/attention/attention-queue-table";
import { Company360OverviewStrips } from "@/components/company-360/company-360-overview-strips";
import { WorkspaceDocumentsPanel } from "@/components/documents/workspace-documents-panel";
import { CompanyRecentOutlook } from "@/components/company-360/company-recent-outlook";
import { EntityActivityOverview } from "@/components/activities/entity-activity-overview";
import { CreateMenu } from "@/components/layout/create-menu";
import { CompanyDocumentKnowledgePanel } from "@/components/company-360/company-document-knowledge-panel";
import { AddFindingPanel } from "@/components/knowledge/add-finding-panel";
import { workspaceDocumentsContextFromCompany } from "@/lib/workspace-documents-data";
import type { SmartDocLibraryRecord } from "@/types/smartdoc-library";
import {
  EMPTY_DOCUMENT_KNOWLEDGE_STATE,
  type CompanyDocumentKnowledgeState,
} from "@/lib/company-document-knowledge";
import { AUTH_ROLE_HEADER } from "@/lib/api-auth";
import type { SourceFinding } from "@/lib/source-findings";
import type { Company360Snapshot } from "@/lib/company-360-data";
import type { Company, SharePointPerson } from "@/types/company";
import type { CommercialPackage } from "@/types/commercial-package";
import type { Activity } from "@/types/activity";
import type { CreateContactInput, UpdateContactInput } from "@/types/contact";
import type { CreateOpportunityInput } from "@/types/deal";
import type { AttentionItem } from "@/types/attention-item";
import { sortAttentionItems } from "@/types/attention-item";
import type { UserRole } from "@/types/auth";
import type { Project } from "@/types/project";
import type { PipelineRow } from "@/types/pipeline";
import { getProjectsForCompany } from "@/lib/project-team-utils";
import { CompanyProjectsTable } from "@/components/project/company-projects-table";
import type { CompanyHeroQuickEdit } from "@/lib/company-identity";
import type { StandardBioUserRecord } from "@/types/user-access";
import { WorkspaceStack } from "@/components/ui/workspace-main";
import { CompanyDuplicateHintBanner } from "@/components/company-360/company-duplicate-hint-banner";
import { WorkspacePanel } from "@/components/ui/smartcrm-icon";
import { WorkspaceNotice } from "@/components/ui/workspace-feedback";
import {
  canCreateOpportunity,
  canManageOpportunityStakeholders,
  canManageProjectStakeholders,
} from "@/lib/permissions";
import {
  companyHasType,
  isOpportunityEligibleCompany,
} from "@/lib/company-classification";
import { hasConfirmedCompetitorKnowledge } from "@/lib/competitor-brief";
import { type CompanyCorrespondenceEvidence } from "@/lib/company-correspondence";
import { filterDismissedAttentionItems } from "@/lib/attention-dismiss-store";
import { company360Href, companyRouteKey } from "@/types/company-360";
import {
  companyLivingPageSection,
  companyMissionControlHref,
} from "@/types/company-mission-control";
import {
  buildCompany360Verdict,
  pickEngageContact,
} from "@/lib/company-360-verdict";
import { computeOpportunityMomentum } from "@/lib/opportunity-intelligence-engine";
import { opportunityStageLabel } from "@/lib/opportunity-overview";
import {
  linkMailConversationToOpportunity,
  type MailOpportunityDraft,
} from "@/lib/mail-opportunity-draft";
import type { WorkspaceSectionNavItem } from "@/components/ui/workspace-section-nav";
import { jumpToWorkspaceSection } from "@/lib/workspace-section-jump";

const subscribeNever = () => () => {};

/** Information budget — attention rows beyond this are noise, not prioritisation. */
const MAX_ATTENTION_ROWS = 5;

/**
 * Company 360 — one living page: identity, next action, mail, people, work.
 */
export function Company360LivingWorkspace({
  snapshot,
  commercialPackages,
  scopedActivities,
  attentionItems,
  companies,
  role,
  onCreateContact,
  onContactUpdate,
  onContactDelete,
  onContactReassign,
  onContactArchive,
  onCompanyUpdated,
  projects,
  onProjectUpdated,
  allPipelines,
  onCreateOpportunity,
  onAssignOpportunityStakeholder,
  onDeleteOpportunity,
  duplicateHint = null,
  initialLastMailAt = null,
  initialLastMailByContactId = {},
  smartDocs = [],
  documentKnowledge = EMPTY_DOCUMENT_KNOWLEDGE_STATE,
  assignableUsers = [],
  onNavSectionsChange,
}: {
  snapshot: Company360Snapshot;
  commercialPackages: CommercialPackage[];
  scopedActivities: Activity[];
  attentionItems: AttentionItem[];
  companies: Company[];
  role: UserRole;
  onCreateContact?: (input: CreateContactInput) => Promise<void>;
  onContactUpdate?: (contactId: string, patch: UpdateContactInput) => Promise<void>;
  onContactDelete?: (contactId: string) => Promise<void>;
  onContactReassign?: (contactId: string, targetCompanyId: string) => Promise<void>;
  onContactArchive?: (contactId: string, archived: boolean) => Promise<void>;
  onCompanyUpdated: (company: Company) => void;
  projects: Project[];
  onProjectUpdated?: (project: Project) => void;
  allPipelines: PipelineRow[];
  onCreateOpportunity?: (input: CreateOpportunityInput) => Promise<PipelineRow>;
  onAssignOpportunityStakeholder?: (
    dealId: string,
    contactId: string,
    projectRole: string,
  ) => Promise<PipelineRow>;
  onDeleteOpportunity?: (dealId: string) => Promise<void>;
  duplicateHint?: import("@/lib/duplicate-management").CompanyDuplicateHint | null;
  initialLastMailAt?: string | null;
  initialLastMailByContactId?: Record<string, string>;
  correspondence?: CompanyCorrespondenceEvidence | null;
  smartDocs?: SmartDocLibraryRecord[];
  documentKnowledge?: CompanyDocumentKnowledgeState;
  assignableUsers?: StandardBioUserRecord[];
  onNavSectionsChange?: (sections: WorkspaceSectionNavItem[]) => void;
}) {
  const { company, header, pipelines: linkedPipelines } = snapshot;
  const identity = buildCompanyHeroIdentity(company);
  const router = useRouter();
  const searchParams = useSearchParams();
  const focusMailId = searchParams.get("mail")?.trim() || null;
  const [documentCount, setDocumentCount] = useState(smartDocs.length);
  const [findings, setFindings] = useState<SourceFinding[]>(documentKnowledge.findings ?? []);
  useWhenChanged(
    [documentKnowledge.findings],
    () => setFindings(documentKnowledge.findings ?? []),
    { runOnMount: false },
  );
  const [activeTool, setActiveTool] = useState<Company360ActiveTool>(null);

  // Deep link: /companies/[id]?edit=1 opens Edit Company immediately
  useEffect(() => {
    const edit = searchParams.get("edit")?.trim().toLowerCase();
    if (edit !== "1" && edit !== "true" && edit !== "company") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot deep link into Edit Company
    setActiveTool("edit-company");
    const params = new URLSearchParams(searchParams.toString());
    params.delete("edit");
    const qs = params.toString();
    const base = company360Href(company);
    router.replace(qs ? `${base}?${qs}` : base, { scroll: false });
  }, [searchParams, router, company]);
  const [createRequestId, setCreateRequestId] = useState(0);
  const [createOpportunityRequestId, setCreateOpportunityRequestId] = useState(0);
  const [attentionDismissTick, setAttentionDismissTick] = useState(0);
  // true only after hydration, so server and first client render agree
  const attentionHydrated = useSyncExternalStore(subscribeNever, () => true, () => false);
  const [discoveryUrl, setDiscoveryUrl] = useState(
    company.Domain ? companyWebsiteHref(company.Domain) : "",
  );
  const [lastMailAt, setLastMailAt] = useState<string | null>(initialLastMailAt);
  const [linkedRevealed, setLinkedRevealed] = useState(false);
  const [opportunitiesRevealed, setOpportunitiesRevealed] = useState(false);
  const [linkOpportunityRequestId, setLinkOpportunityRequestId] = useState(0);
  const [linkProjectRequestId, setLinkProjectRequestId] = useState(0);
  const [ownerSaving, setOwnerSaving] = useState(false);
  const [ownerError, setOwnerError] = useState<string | null>(null);
  const [ownerNotice, setOwnerNotice] = useState<string | null>(null);
  const [lastMailByContactId, setLastMailByContactId] = useState<Record<string, string>>(
    initialLastMailByContactId,
  );
  const [mailRequest, setMailRequest] = useState<{
    id: number;
    draft: MailOpportunityDraft;
  } | null>(null);
  const [outlookReload, setOutlookReload] = useState(0);
  const [localActivities, setLocalActivities] = useState(scopedActivities);
  const [syncedScopedActivities, setSyncedScopedActivities] = useState(scopedActivities);
  if (syncedScopedActivities !== scopedActivities) {
    setSyncedScopedActivities(scopedActivities);
    setLocalActivities(scopedActivities);
  }

  const handleActivityAdded = useCallback((created?: Activity) => {
    if (!created) return;
    setLocalActivities((curr) =>
      curr.some((item) => item.ActivityID === created.ActivityID)
        ? curr.map((item) => (item.ActivityID === created.ActivityID ? created : item))
        : [created, ...curr],
    );
  }, []);

  const handleActivityUpdated = useCallback((updated: Activity) => {
    setLocalActivities((curr) =>
      curr.map((item) => (item.ActivityID === updated.ActivityID ? updated : item)),
    );
  }, []);

  const saveCompanyFindings = useCallback(
    async (next: SourceFinding[]) => {
      const previous = findings;
      setFindings(next);
      const response = await fetch(
        `/api/companies/${encodeURIComponent(company.CompanyID)}/findings`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            [AUTH_ROLE_HEADER]: role,
          },
          body: JSON.stringify({ findings: next }),
        },
      );
      if (!response.ok) {
        setFindings(previous);
        const payload = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(payload?.error || "Could not save finding");
      }
      const payload = (await response.json().catch(() => null)) as {
        findings?: SourceFinding[];
      } | null;
      if (Array.isArray(payload?.findings)) setFindings(payload.findings);
    },
    [company.CompanyID, findings, role],
  );

  useWhenChanged([attentionItems], () => setAttentionDismissTick(0));

  const companyActivities = useMemo(
    () => getActivitiesForCompany(localActivities, company),
    [localActivities, company],
  );

  const companyMatchEmails = useMemo(() => {
    const emails: string[] = [];
    for (const c of company.contacts ?? []) {
      if (c.Email?.trim()) emails.push(c.Email.trim());
    }
    if (company.Email?.trim()) emails.push(company.Email.trim());
    return emails;
  }, [company.contacts, company.Email]);

  const pendingCommitment = useMemo(() => {
    const pending = pickPendingCommitment(companyActivities);
    return pending ? toPendingCommitmentView(pending) : null;
  }, [companyActivities]);

  const linkedProjects = useMemo(() => {
    try {
      return getProjectsForCompany(company.CompanyID, projects, {
        contactIds: (company.contacts ?? []).map((contact) => contact.ContactID),
      });
    } catch (error) {
      console.error("[company-360] linked projects failed", error);
      return [];
    }
  }, [company.CompanyID, company.contacts, projects]);

  // Attention only says what the hero did not already say.
  const heroRuleId = header.recommendedAction?.ruleId ?? null;
  const heroAction = header.recommendedAction?.action ?? null;
  const nothingRecordedYet = companyActivities.length === 0 && !lastMailAt;
  const visibleAttentionItems = useMemo(() => {
    void attentionDismissTick;
    const sorted = sortAttentionItems(attentionItems).filter((item) => {
      if (heroRuleId && item.ruleId === heroRuleId) return false;
      if (heroAction && item.suggestedAiAction === heroAction) return false;
      // The hero already states "no interaction recorded yet" — per-person echoes add nothing.
      if (nothingRecordedYet && item.ruleId === "no_activity") return false;
      return true;
    });
    const live = attentionHydrated ? filterDismissedAttentionItems(sorted) : sorted;
    return live.slice(0, MAX_ATTENTION_ROWS);
  }, [attentionItems, attentionDismissTick, attentionHydrated, heroRuleId, heroAction, nothingRecordedYet]);

  const routeKey = companyRouteKey(company);

  useEffect(() => {
    const hash = typeof window !== "undefined" ? window.location.hash : "";
    const viewParam = searchParams.get("view");
    const tabParam = searchParams.get("tab");
    const section =
      companyLivingPageSection(viewParam ?? tabParam, hash) ??
      (searchParams.get("mail")?.trim() ? "outlook" : null);

    if (viewParam || (tabParam && tabParam !== "overview")) {
      const href = companyMissionControlHref(routeKey);
      router.replace(section ? `${href}#${section}` : href, { scroll: false });
    }

    if (section && typeof document !== "undefined") {
      jumpToWorkspaceSection(section, { updateHash: false });
    }
  }, [searchParams, routeKey, router]);

  const stalledDeal = useMemo(() => {
    return linkedPipelines.find((deal) => {
      const dealActivities = getActivitiesForDeal(scopedActivities, deal.id);
      return computeOpportunityMomentum(dealActivities) === "Stalled";
    });
  }, [linkedPipelines, scopedActivities]);

  const verdict = useMemo(() => {
    const rec = header.recommendedAction;
    const engineAction =
      rec && typeof rec === "object" && "action" in rec && rec.action
        ? rec.action
        : rec?.title ?? "Review this account";
    return buildCompany360Verdict({
      engineAction,
      engineReason: rec?.reason ?? "",
      lastActivityAt: companyActivities[0]?.ActivityDate ?? null,
      lastMailAt,
      stalledDealName: stalledDeal?.assetName ?? null,
      stalledDealStage: stalledDeal
        ? opportunityStageLabel(stalledDeal, commercialPackages)
        : null,
      engageContact: pickEngageContact(company.contacts ?? []),
      competitorWatch: companyHasType(company, "Competitor"),
      hasCompetitorFacts: hasConfirmedCompetitorKnowledge(findings),
    });
  }, [
      header.recommendedAction,
      companyActivities,
      lastMailAt,
      stalledDeal,
      commercialPackages,
      company.contacts,
      findings,
      company,
    ],
  );

  const handleImported = (updated: Company) => {
    onCompanyUpdated(updated);
  };

  const handleSaveCompany = async (edit: CompanyHeroQuickEdit) => {
    const { syncCompanyRecord } = await import("@/lib/sync-company");
    const patch = companyHeroQuickEditToPatch(edit, companies, company.AccountOwner);
    const updated = await syncCompanyRecord(company.CompanyID, patch);
    onCompanyUpdated(updated);
    setActiveTool(null);
  };

  const handleOwnerChange = async (owner: SharePointPerson) => {
    if (owner.Id === company.AccountOwner?.Id) return;
    setOwnerSaving(true);
    setOwnerError(null);
    setOwnerNotice(null);
    try {
      const { syncCompanyRecord } = await import("@/lib/sync-company");
      const updated = await syncCompanyRecord(company.CompanyID, { AccountOwner: owner });
      onCompanyUpdated(updated);
      setOwnerNotice(
        `Responsibility for ${updated.Title} assigned to ${owner.Title} — they have been informed.`,
      );
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("smartcrm:notifications-refresh"));
      }
    } catch (error) {
      console.error("[company-360] Could not change account owner", error);
      setOwnerError("The account owner was not changed. Nothing was lost — please try again.");
    } finally {
      setOwnerSaving(false);
    }
  };

  const handleNewContact = useCallback(() => {
    setActiveTool(null);
    setCreateRequestId((value) => value + 1);
    if (typeof window !== "undefined") {
      window.requestAnimationFrame(() => {
        document.getElementById("contacts")?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      });
    }
  }, []);

  const handleNewOpportunity = useCallback(() => {
    setActiveTool(null);
    setOpportunitiesRevealed(true);
    setCreateOpportunityRequestId((value) => value + 1);
  }, []);

  const openOpportunityFromMail = (draft: MailOpportunityDraft) => {
    setOpportunitiesRevealed(true);
    setMailRequest({ id: Date.now(), draft });
  };

  const handleOpportunityCreated = async (deal: { id: string }) => {
    const draft = mailRequest?.draft;
    if (!draft) return;
    try {
      await linkMailConversationToOpportunity(draft.conversationId, deal.id, role);
      setOutlookReload((value) => value + 1);
      setMailRequest(null);
    } catch (error) {
      console.error("[company-360] Could not attach mail to the new opportunity", error);
    }
  };

  const handleRunWebsiteDiscovery = (url: string) => {
    setDiscoveryUrl(url);
    setActiveTool("website-discovery");
  };

  const sellTo = isOpportunityEligibleCompany(company);
  const canCreateOpp =
    canCreateOpportunity(role) && Boolean(onCreateOpportunity) && sellTo;
  const canLinkOpp = canManageOpportunityStakeholders(role);
  const canLinkProj = canManageProjectStakeholders(role);

  const handleConnectOpportunity = useCallback(() => {
    setOpportunitiesRevealed(true);
    setLinkOpportunityRequestId((value) => value + 1);
    jumpToWorkspaceSection("opportunities");
  }, []);

  const handleConnectProject = useCallback(() => {
    setLinkedRevealed(true);
    setLinkProjectRequestId((value) => value + 1);
    jumpToWorkspaceSection("projects");
  }, []);

  const handleExecuteRecommendedAction = useCallback(
    (actionLabel: string) => {
      const lower = actionLabel.toLowerCase();
      if (lower.includes("classify") || lower.includes("edit") || lower.includes("owner")) {
        setActiveTool("edit-company");
        return;
      }
      if (lower.includes("contact") || lower.includes("stakeholder")) {
        handleNewContact();
        return;
      }
      if (lower.includes("opportunity") || lower.includes("deal")) {
        if (canCreateOpp) handleNewOpportunity();
        else handleConnectOpportunity();
        return;
      }
      if (lower.includes("document")) {
        jumpToWorkspaceSection("documents");
        return;
      }
      if (lower.includes("write") || lower.includes("mail") || lower.includes("call") || lower.includes("follow")) {
        jumpToWorkspaceSection("outlook");
        return;
      }
      const targetId = visibleAttentionItems.length > 0 ? "attention" : "contacts";
      jumpToWorkspaceSection(targetId);
    },
    [
      handleNewContact,
      handleNewOpportunity,
      handleConnectOpportunity,
      canCreateOpp,
      visibleAttentionItems.length,
    ],
  );

  // Opportunities stay on the page when any are linked, for every sell-to company,
  // or when the user chooses to connect an existing opportunity.
  const opportunitiesEmpty = linkedPipelines.length === 0;
  const projectsEmpty = linkedProjects.length === 0;
  const showOpportunitiesPanel = !opportunitiesEmpty || sellTo || opportunitiesRevealed;
  const showProjectsPanel = !projectsEmpty || linkedRevealed;
  const showFoldedLine = !linkedRevealed && projectsEmpty;
  const isCompetitorCompany = companyHasType(company, "Competitor");

  const navSections = useMemo<WorkspaceSectionNavItem[]>(() => {
    const items: WorkspaceSectionNavItem[] = [
      { id: "activities", label: "Tasks", shortcut: "T" },
      { id: "contacts", label: "People", count: company.contacts.length, shortcut: "P" },
      { id: "outlook", label: "Outlook", shortcut: "O" },
    ];
    if (showOpportunitiesPanel) {
      items.push({
        id: "opportunities",
        label: "Opportunities",
        count: linkedPipelines.length,
        shortcut: "U",
      });
    }
    if (showProjectsPanel) {
      items.push({
        id: "projects",
        label: "Projects",
        count: linkedProjects.length,
        shortcut: "R",
      });
    }
    if (visibleAttentionItems.length > 0) {
      items.push({
        id: "attention",
        label: "Attention",
        count: visibleAttentionItems.length,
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
    items.push({
      id: "findings",
      label: isCompetitorCompany ? "Competitor" : "Findings",
      count: findings.length,
      shortcut: "F",
    });
    return items;
  }, [
    company.contacts.length,
    showOpportunitiesPanel,
    linkedPipelines.length,
    showProjectsPanel,
    linkedProjects.length,
    visibleAttentionItems.length,
    documentCount,
    isCompetitorCompany,
    findings.length,
  ]);

  useEffect(() => {
    onNavSectionsChange?.(navSections);
  }, [navSections, onNavSectionsChange]);

  return (
    <WorkspaceStack>
      <CompanyDuplicateHintBanner hint={duplicateHint} />
      {ownerError ? (<WorkspaceNotice onDismiss={() => setOwnerError(null)}>{ownerError}</WorkspaceNotice>) : null}
      {ownerNotice ? (<WorkspaceNotice tone="info" onDismiss={() => setOwnerNotice(null)}>{ownerNotice}</WorkspaceNotice>) : null}
      <section className="dashboard-card overflow-hidden">
        <div className="px-6 py-5">
          {activeTool === "edit-company" ? (
            <div>
              <div className="mb-3 flex justify-end">
                <Company360ActionsBar
                  role={role}
                  activeTool={activeTool}
                  onToolChange={setActiveTool}
                  onNewContact={handleNewContact}
                  onNewOpportunity={canCreateOpp ? handleNewOpportunity : undefined}
                />
              </div>
              <CompanyInlineEditPanel
                company={company}
                companies={companies}
                assignableUsers={assignableUsers}
                onSave={handleSaveCompany}
                onCancel={() => setActiveTool(null)}
              />
            </div>
          ) : (
            <CompanyWorkspaceHeader
              header={header}
              identity={identity}
              company={company}
              companies={companies}
              role={role}
              assignableUsers={assignableUsers}
              pendingCommitment={pendingCommitment}
              onCompanyUpdated={onCompanyUpdated}
              onCommitmentChanged={undefined}
              onOwnerChange={handleOwnerChange}
              ownerSaving={ownerSaving}
              verdict={verdict}
              linkedDeals={linkedPipelines}
              linkedProjects={linkedProjects}
              onConnectOpportunity={canLinkOpp ? handleConnectOpportunity : undefined}
              onNewOpportunity={canCreateOpp ? handleNewOpportunity : undefined}
              onConnectProject={canLinkProj ? handleConnectProject : undefined}
              onExecuteRecommendedAction={handleExecuteRecommendedAction}
              trailing={
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <CreateMenu
                    variant="header"
                    activityPreset={{
                      Company: { CompanyID: company.CompanyID },
                    }}
                    companies={companies}
                    pipelines={linkedPipelines}
                    mailTo={
                      company.contacts.find((c) => c.Email?.trim())?.Email?.trim() ||
                      company.Email?.trim() ||
                      undefined
                    }
                    meetingSubject={company.Title}
                    onActivityCreated={handleActivityAdded}
                    onCreateOpportunity={canCreateOpp ? handleNewOpportunity : undefined}
                  />
                  <Company360ActionsBar
                    role={role}
                    activeTool={activeTool}
                    onToolChange={setActiveTool}
                    onNewContact={handleNewContact}
                    onNewOpportunity={canCreateOpp ? handleNewOpportunity : undefined}
                  />
                </div>
              }
            />
          )}

          {activeTool === "quick-import" ? (
            <div className="mt-4 border-t border-carbon-blue/8 pt-4">
              <QuickImportPanel
                role={role}
                embedded
                companies={companies}
                contextCompanyId={company.CompanyID}
                onImported={handleImported}
                onRunWebsiteDiscovery={handleRunWebsiteDiscovery}
              />
            </div>
          ) : null}

          {activeTool === "website-discovery" ? (
            <div className="mt-4 border-t border-carbon-blue/8 pt-4">
              <WebsiteDiscoveryPanel
                role={role}
                embedded
                companies={companies}
                context="company"
                initialUrl={discoveryUrl}
                onImported={handleImported}
              />
            </div>
          ) : null}
        </div>
      </section>

      <EntityActivityOverview
        scope="company"
        companyId={company.CompanyID}
        companyName={company.Title}
        companyDomain={company.Domain}
        matchEmails={companyMatchEmails}
        activities={companyActivities}
        companies={companies}
        pipelines={allPipelines}
        assignableUsers={assignableUsers}
        onActivityAdded={handleActivityAdded}
        onActivityUpdated={handleActivityUpdated}
      />

      <Company360OverviewStrips
        company={company}
        companies={companies}
        role={role}
        activities={localActivities}
        deals={linkedPipelines}
        pipelines={allPipelines}
        commercialPackages={commercialPackages}
        allProjects={projects}
        onCreateContact={onCreateContact}
        onContactUpdate={onContactUpdate}
        onContactDelete={onContactDelete}
        onContactReassign={onContactReassign}
        onContactArchive={onContactArchive}
        onProjectUpdated={onProjectUpdated}
        createRequestId={createRequestId}
        linkOpportunityRequestId={linkOpportunityRequestId}
        createOpportunityRequestId={createOpportunityRequestId}
        onRequestCreateOpportunity={canCreateOpp ? handleNewOpportunity : undefined}
        lastMailByContactId={lastMailByContactId}
        outlook={
          <WorkspacePanel title="Recent Outlook" id="outlook" icon="email">
            <CompanyRecentOutlook
              companyId={company.CompanyID}
              contacts={company.contacts ?? []}
              role={role}
              deals={linkedPipelines}
              canCreateOpportunity={canCreateOpp}
              reloadToken={outlookReload}
              onCreateFromMail={openOpportunityFromMail}
              focusMailId={focusMailId}
              onLatestMailAt={(sentAt) => {
                if (sentAt) setLastMailAt(sentAt);
              }}
              onContactLastMail={(byId) => {
                setLastMailByContactId((current) => ({ ...current, ...byId }));
              }}
            />
          </WorkspacePanel>
        }
        showOpportunities={showOpportunitiesPanel}
        canCreateOpportunity={canCreateOpp}
        canManageOpportunityStakeholders={canManageOpportunityStakeholders(role)}
        onCreateOpportunity={onCreateOpportunity}
        onAssignOpportunityStakeholder={onAssignOpportunityStakeholder}
        onDeleteOpportunity={onDeleteOpportunity}
        onCompanyUpdated={onCompanyUpdated}
        mailRequest={mailRequest}
        onOpportunityCreated={handleOpportunityCreated}
        onMailDraftDismiss={() => setMailRequest(null)}
      />

      {showProjectsPanel ? (
        <WorkspacePanel title="Projects" id="projects" count={linkedProjects.length}>
          <CompanyProjectsTable
            projects={linkedProjects}
            companyId={company.CompanyID}
            company={company}
            allProjects={projects}
            companies={companies}
            role={role}
            onProjectUpdated={onProjectUpdated}
            linkRequestId={linkProjectRequestId}
          />
        </WorkspacePanel>
      ) : null}

      {showFoldedLine ? (
        <p id="projects" className="px-1 text-[13px] text-carbon-blue/50">
          No projects linked yet.{" "}
          <button
            type="button"
            onClick={handleConnectProject}
            className="font-semibold text-upcycle-orange hover:underline"
          >
            Connect project
          </button>
          {!showOpportunitiesPanel && canLinkOpp ? (
            <>
              {" · "}
              <button
                type="button"
                onClick={handleConnectOpportunity}
                className="font-semibold text-upcycle-orange hover:underline"
              >
                Connect opportunity
              </button>
            </>
          ) : null}
        </p>
      ) : null}

      {visibleAttentionItems.length > 0 ? (
        <WorkspacePanel
          title="Attention"
          id="attention"
          count={visibleAttentionItems.length}
        >
          <AttentionQueueTable
            items={visibleAttentionItems}
            emptyMessage="No open attention for this company."
            onItemDismissed={() =>
              setAttentionDismissTick((value) => value + 1)
            }
          />
        </WorkspacePanel>
      ) : null}

      <WorkspacePanel
        title="Documents"
        id="documents"
        count={documentCount}
        collapsible
        defaultCollapsed
        collapseStorageKey={`company-${company.CompanyID}-documents`}
      >
        <div className="space-y-4">
          <CompanyDocumentKnowledgePanel
            companyId={company.CompanyID}
            documents={smartDocs}
            initialState={documentKnowledge}
          />
          <WorkspaceDocumentsPanel
            context={workspaceDocumentsContextFromCompany(company)}
            pipelines={linkedPipelines}
            companies={companies}
            activities={scopedActivities}
            onDocumentCountChange={setDocumentCount}
          />
        </div>
      </WorkspacePanel>

      {/* Writing comes after reading — the finding form lives collapsed at the bottom. */}
      <WorkspacePanel
        title={companyHasType(company, "Competitor") ? "Competitor knowledge" : "Findings"}
        id="findings"
        count={findings.length}
        collapsible
        defaultCollapsed={!companyHasType(company, "Competitor")}
        collapseStorageKey={`company-${company.CompanyID}-findings`}
      >
        <AddFindingPanel
          targetLabel="this company"
          findings={findings}
          onFindingsChange={saveCompanyFindings}
          mode={companyHasType(company, "Competitor") ? "competitor" : "default"}
          companyId={company.CompanyID}
        />
      </WorkspacePanel>
    </WorkspaceStack>
  );
}
