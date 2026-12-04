"use client";

import { SmartAssistCopilotPanel } from "@/components/smartassist/smart-assist-copilot-view";
import { CollapsibleSection } from "@/components/ui/collapsible-section";
import { dedupeByCompany, TODAY_PROPOSALS_VISIBLE } from "@/lib/attention-focus";
import { useSmartAssist } from "@/context/smart-assist-context";

/**
 * Surfaces Active Assist — prepare activities, reminders, record updates.
 * SmartAssist prepares; the user decides. FS-013 Active Operating Loop.
 */
export function SmartAssistCopilotHost({
  companyName,
  compact = false,
  suppressNames = [],
}: {
  /** When set, only show proposals for this account. */
  companyName?: string;
  /** Today: one proposal per company, only the top few. */
  compact?: boolean;
  /** Companies already named in the queue keep a single next step. */
  suppressNames?: string[];
}) {
  const { focus, refresh, visible, loading } = useSmartAssist();

  if (!visible) return null;
  if (loading) {
    const line = <p className="text-[13px] text-carbon-blue/60">Checking for work to approve.</p>;
    return compact ? (
      <CollapsibleSection title="Checking for work to approve" tier="nice-to-have">
        {line}
      </CollapsibleSection>
    ) : (
      line
    );
  }

  let proposals = focus?.copilotProposals ?? [];
  if (companyName?.trim()) {
    const needle = companyName.trim().toLowerCase();
    proposals = proposals.filter(
      (proposal) => proposal.companyName?.trim().toLowerCase() === needle,
    );
  } else if (compact) {
    const hidden = new Set(suppressNames.map((name) => name.trim().toLowerCase()).filter(Boolean));
    proposals = dedupeByCompany(proposals).filter((proposal) => {
      const name = proposal.companyName?.trim().toLowerCase();
      const id = proposal.companyId?.trim().toLowerCase();
      if (name && hidden.has(name)) return false;
      if (id && hidden.has(id)) return false;
      return true;
    }).slice(0, TODAY_PROPOSALS_VISIBLE);
  }

  if (proposals.length === 0) return null;

  const panel = (
    <SmartAssistCopilotPanel
      proposals={proposals}
      onRefresh={refresh}
      onNavigate={() => undefined}
      hideHeading={compact}
    />
  );
  if (!compact) return panel;
  return (
    <CollapsibleSection
      title={`Ready for you to approve · ${proposals.length}`}
      tier="nice-to-have"
    >
      {panel}
    </CollapsibleSection>
  );
}
