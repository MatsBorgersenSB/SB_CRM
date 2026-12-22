import type { UserRole } from "@/types/auth";
import { canAccessRoute } from "@/lib/permissions";
import type { RecentVisitKind } from "@/lib/recent-workspace-visits";

export type SidebarSubSection = {
  label: string;
  href: string;
  hint?: string;
};

export type SidebarFlyoutConfig = {
  title: string;
  rootHref: string;
  rootActionLabel?: string;
  sections: SidebarSubSection[];
  recentKind?: RecentVisitKind;
  recentLabel?: string;
};

const FLYOUT_CONFIGS: Record<string, SidebarFlyoutConfig> = {
  Today: {
    title: "Today",
    rootHref: "/",
    rootActionLabel: "Open Today",
    sections: [
      { label: "Focus queue", href: "/", hint: "What deserves attention now" },
      { label: "All attention", href: "/attention", hint: "Full priority queue" },
      { label: "Prospecting", href: "/prospecting", hint: "Outbound focus" },
      { label: "Growth & market", href: "/growth", hint: "Market intelligence" },
    ],
  },
  Mail: {
    title: "Mail",
    rootHref: "/mail",
    rootActionLabel: "Open inbox",
    sections: [
      { label: "Clear my mail", href: "/mail?mode=clear", hint: "Decide one by one" },
      { label: "Needs you", href: "/mail?view=needs_you", hint: "Awaiting reply" },
      { label: "Waiting", href: "/mail?view=waiting", hint: "Waiting on them" },
      { label: "Unlinked", href: "/mail?view=unlinked", hint: "Not yet matched" },
      { label: "All mail", href: "/mail?view=all", hint: "Full conversation list" },
    ],
  },
  Companies: {
    title: "Companies",
    rootHref: "/companies",
    rootActionLabel: "All companies",
    recentKind: "company",
    recentLabel: "Recent companies",
    sections: [
      { label: "My companies", href: "/companies?view=my_companies" },
      { label: "Needs attention", href: "/companies?view=needs_attention" },
      { label: "Customers", href: "/companies?type=Customer" },
      { label: "Prospects", href: "/companies?type=Prospect" },
      { label: "Suppliers", href: "/companies?type=Supplier%20%2F%20Vendor" },
      { label: "Partners", href: "/companies?type=Partner" },
      { label: "Strategic accounts", href: "/companies?view=strategic_accounts" },
    ],
  },
  People: {
    title: "People",
    rootHref: "/contacts",
    rootActionLabel: "All people",
    recentKind: "contact",
    recentLabel: "Recent people",
    sections: [
      { label: "All people", href: "/contacts" },
      { label: "Active", href: "/contacts?status=Active" },
      { label: "Strategic", href: "/contacts?relationship=Strategic" },
      { label: "Prospecting", href: "/contacts?status=Prospecting" },
      { label: "Vendors", href: "/contacts?relationship=Vendor" },
    ],
  },
  Opportunities: {
    title: "Opportunities",
    rootHref: "/opportunities",
    rootActionLabel: "All deals",
    recentKind: "opportunity",
    recentLabel: "Recent opportunities",
    sections: [
      { label: "List view", href: "/opportunities?display=list" },
      { label: "Pipeline board", href: "/opportunities?display=tiles" },
      { label: "Project sales", href: "/opportunities?display=tiles&pipeline=project-sales" },
      { label: "Offer sales", href: "/opportunities?display=tiles&pipeline=offer-sales" },
      { label: "All opportunities", href: "/opportunities?view=all" },
    ],
  },
  Activities: {
    title: "Activities",
    rootHref: "/activities",
    rootActionLabel: "Open table",
    sections: [
      { label: "Table", href: "/activities", hint: "Filter & manage work" },
      { label: "Agenda", href: "/activities?mode=agenda", hint: "Upcoming schedule" },
      { label: "Board", href: "/activities?mode=board", hint: "Status columns" },
      { label: "Calendar", href: "/activities?mode=calendar", hint: "Month & week view" },
      { label: "Timeline", href: "/activities?mode=timeline", hint: "Chronological log" },
    ],
  },
  Projects: {
    title: "Projects",
    rootHref: "/projects",
    rootActionLabel: "All projects",
    recentKind: "project",
    recentLabel: "Recent projects",
    sections: [
      { label: "All projects", href: "/projects" },
      { label: "Active", href: "/projects?status=Active" },
      { label: "Planning", href: "/projects?status=Planning" },
      { label: "Needs attention", href: "/projects?health=Needs%20Attention" },
      { label: "At risk", href: "/projects?health=At%20Risk" },
    ],
  },
  Documents: {
    title: "Documents",
    rootHref: "/documents",
    rootActionLabel: "All documents",
    sections: [
      { label: "All documents", href: "/documents", hint: "Company, deal, and project files" },
      { label: "Needs a document", href: "/documents#needs-document", hint: "Missing critical files" },
      { label: "Recently filed", href: "/documents?recency=30d", hint: "Added in the last 30 days" },
      { label: "Supplier quotes", href: "/documents?origin=external&type=Quotation", hint: "External quotations" },
      { label: "Permits & certificates", href: "/documents?q=permit", hint: "Authority and certificate files" },
      { label: "On an opportunity", href: "/documents?status=in_set", hint: "Filed on a deal" },
    ],
  },
  Knowledge: {
    title: "Knowledge",
    rootHref: "/knowledge",
    rootActionLabel: "Open library",
    sections: [
      { label: "Knowledge at risk", href: "/documents#at-risk", hint: "Stale or unverified files" },
      { label: "Documents library", href: "/documents", hint: "Company & deal files" },
      { label: "Intelligence center", href: "/intelligence", hint: "Cross-account signals" },
    ],
  },
  Admin: {
    title: "Administration",
    rootHref: "/administration",
    rootActionLabel: "Overview",
    sections: [
      { label: "Workspace Architect", href: "/administration/workspace-architect" },
      { label: "Assisted Configuration", href: "/administration/assisted-configuration" },
      { label: "Users & Access", href: "/administration/users-access" },
      { label: "Duplicate Manager", href: "/administration/duplicates" },
    ],
  },
};

function routePathname(href: string): string {
  const withoutHash = href.split("#")[0] ?? href;
  return withoutHash.split("?")[0] ?? withoutHash;
}

export function getSidebarFlyoutConfig(
  label: string,
  role: UserRole,
): SidebarFlyoutConfig | null {
  const config = FLYOUT_CONFIGS[label];
  if (!config) return null;

  const allowedSections = config.sections.filter((section) =>
    canAccessRoute(role, routePathname(section.href)),
  );
  if (allowedSections.length === 0) return null;

  return {
    ...config,
    sections: allowedSections,
  };
}
