"use client";

import { useEffect, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { KnowledgeProposalReview } from "@/components/ai/knowledge-proposal-review";
import { WorkspaceChrome } from "@/components/layout/workspace-chrome";
import { WorkspaceMain, WorkspaceStack } from "@/components/ui/workspace-main";
import { WorkspacePageTitle } from "@/components/ui/workspace-page-title";
import { WorkspaceTopBar } from "@/components/ui/workspace-top-bar";
import { WorkspacePanel } from "@/components/ui/smartcrm-icon";
import { useAuth } from "@/context/auth-context";
import type { StoredResearchReport } from "@/types/research-report";
import { company360Href } from "@/types/company-360";
import { deal360Href } from "@/types/relationship-navigation";

type KnowledgeShellProps = {
  researchReports?: StoredResearchReport[];
  selectedReportId?: string;
};

export function KnowledgeShell({
  researchReports = [],
  selectedReportId,
}: KnowledgeShellProps) {
  const { user } = useAuth();
  const router = useRouter();

  useEffect(() => {
    const hash = window.location.hash;
    if (hash === "#documents" || hash === "#needs-document" || hash === "#at-risk") {
      router.replace(`/documents${hash}`);
    }
  }, [router]);

  const selectedReport = useMemo(() => {
    if (!selectedReportId) return null;
    return (
      researchReports.find(
        (r) =>
          r.reportId.toLowerCase() === selectedReportId.toLowerCase() ||
          r.id.toLowerCase() === selectedReportId.toLowerCase(),
      ) ?? null
    );
  }, [researchReports, selectedReportId]);

  return (
    <WorkspaceChrome>
      <WorkspaceTopBar icon="document" title="Knowledge" />

      <WorkspaceMain>
        <WorkspaceStack>
          <section className="dashboard-card p-4 sm:p-6">
            <WorkspacePageTitle
              icon="document"
              title="Knowledge"
              subtitle="Validated intelligence behind our relationships and deals — what we have confirmed, and what still needs a decision."
              actions={
                <Link
                  href="/documents"
                  className="inline-flex border border-carbon-blue/15 px-3 py-1.5 text-[13px] font-semibold text-carbon-blue hover:border-upcycle-orange hover:text-upcycle-orange"
                >
                  Open documents
                </Link>
              }
            />
          </section>

          {selectedReport ? (
            <WorkspacePanel title={selectedReport.typeLabel}>
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-mono text-[11px] font-semibold text-upcycle-orange">
                      {selectedReport.reportId} · Rev {selectedReport.revision}
                    </p>
                    <h2 className="mt-1 text-lg font-semibold text-carbon-blue">
                      {selectedReport.title}
                    </h2>
                    <p className="mt-1 text-sm text-carbon-blue/65">
                      {selectedReport.strategicPriority}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 text-[12px] font-semibold">
                    {selectedReport.metadata.companyId ? (
                      <Link
                        href={company360Href(selectedReport.metadata.companyId)}
                        className="text-upcycle-orange hover:underline"
                      >
                        {selectedReport.metadata.companyName ?? "Open company"} →
                      </Link>
                    ) : null}
                    {selectedReport.metadata.dealId ? (
                      <Link
                        href={deal360Href(selectedReport.metadata.dealId)}
                        className="text-upcycle-orange hover:underline"
                      >
                        {selectedReport.metadata.dealName ?? "Open opportunity"} →
                      </Link>
                    ) : null}
                    <Link
                      href="/knowledge"
                      className="border border-carbon-blue/15 px-2.5 py-1 text-carbon-blue/70 hover:border-upcycle-orange hover:text-upcycle-orange"
                    >
                      Close report
                    </Link>
                  </div>
                </div>
                <div className="grid gap-4 border-t border-carbon-blue/8 pt-4 sm:grid-cols-2">
                  {selectedReport.sections.map((section) => (
                    <div key={section.id} className="space-y-1.5">
                      <h3 className="text-[11px] font-bold uppercase tracking-wider text-carbon-blue/60">
                        {section.title}
                      </h3>
                      {section.paragraphs.map((paragraph, index) => (
                        <p key={index} className="text-[13px] leading-relaxed text-carbon-blue/80">
                          {paragraph}
                        </p>
                      ))}
                      {section.bullets.length > 0 ? (
                        <ul className="space-y-1 text-[13px] text-carbon-blue/80">
                          {section.bullets.map((bullet, index) => (
                            <li key={index}>
                              <span className="font-semibold text-carbon-blue">
                                {bullet.label}
                              </span>
                              {bullet.detail ? (
                                <span className="text-carbon-blue/65"> — {bullet.detail}</span>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            </WorkspacePanel>
          ) : null}

          <KnowledgeProposalReview
            scope={{ all: true }}
            role={user.role}
            variant="collapsed"
          />
        </WorkspaceStack>
      </WorkspaceMain>
    </WorkspaceChrome>
  );
}
