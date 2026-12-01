import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildActivityFilterChips,
  buildActivityReviewRows,
  COMPANY_UNLINKED,
  computeScopeCounts,
  DEFAULT_ACTIVITY_QUERY,
  filterActivityReviewRows,
  groupActivityReviewRows,
  OWNER_SPECIAL,
  parseActivityQueryFromSearchParams,
  serializeActivityQueryToSearchParams,
  sortActivityReviewRows,
} from "./activity-query";
import type { Activity } from "@/types/activity";
import type { Company } from "@/types/company";
import type { PipelineRow } from "@/types/pipeline";

const NOW = new Date("2026-12-01T10:00:00.000Z");

const COMPANIES: Company[] = [
  {
    id: 1,
    CompanyID: "CO-001",
    Title: "Nordic Bioenergy AS",
    companyType: ["Customer"],
    Industry: "Energy",
    Country: { Id: 1, Title: "Norway" },
    City: "Oslo",
    Address: "",
    Website: "",
    CompanyOwner: null,
    AccountStatus: "Active",
    contacts: [
      {
        id: 101,
        ContactID: "CNT-101",
        Title: "Ingrid Solberg",
        FirstName: "Ingrid",
        LastName: "Solberg",
        Email: "ingrid@nordicbio.no",
        Phone: "",
        JobTitle: "VP Operations",
        Status: "Active",
        BuyingRole: "Decision Maker",
        RelationshipLevel: "Strategic",
        Company: { Id: 1, Title: "Nordic Bioenergy AS" },
        ContactOwner: null,
      },
    ],
  } as unknown as Company,
  {
    id: 2,
    CompanyID: "CO-002",
    Title: "Fjord Timber AB",
    companyType: ["Prospect"],
    Industry: "Forestry",
    Country: { Id: 2, Title: "Sweden" },
    City: "Gothenburg",
    Address: "",
    Website: "",
    CompanyOwner: null,
    AccountStatus: "Active",
    contacts: [],
  } as unknown as Company,
];

const PIPELINES: PipelineRow[] = [
  {
    id: "OPP-042",
    assetName: "Oslo Biogas Expansion",
    company: "Nordic Bioenergy AS",
    status: "Feedstock Analysis",
    stage: "feedstock",
    value: 4_500_000,
    currency: "EUR",
    probability: 55,
    expectedClose: "2027-03-01",
    owner: "Andreas",
    region: "Nordics",
    sector: "Energy & Utilities",
  } as unknown as PipelineRow,
];

function makeActivity(partial: Partial<Activity> & { id: number; ActivityID: string }): Activity {
  return {
    ActivityType: "Meeting",
    ActivityDate: "2026-11-28T09:00:00.000Z",
    Subject: "Default subject",
    ActivityDescription: "",
    Company: null,
    Contact: null,
    Deal: null,
    ActivityOwner: null,
    ActionRequired: false,
    NextAction: "",
    NextActionDate: "",
    ActionStatus: "Planned",
    ActionOutcome: "",
    ...partial,
  };
}

const SAMPLE_ACTIVITIES: Activity[] = [
  makeActivity({
    id: 1,
    ActivityID: "ACT-1001",
    ActivityType: "Meeting",
    ActivityDate: "2026-11-25T10:00:00.000Z",
    Subject: "Feedstock workshop with Oslo team",
    ActivityDescription: "Reviewed woodchip supply and pyrolysis reactor throughput.",
    Summary: "Customer approved Phase 1 technical specs.",
    Company: { Id: 1, Title: "Nordic Bioenergy AS" },
    Contact: { Id: 101, Title: "CNT-101" },
    Deal: { Id: 0, Title: "OPP-042" },
    ActivityOwner: { Id: 1, Title: "Andreas", Email: "andreas@standardbio.no" },
    ActionRequired: true,
    NextAction: "Send revised CAPEX table",
    NextActionDate: "2026-11-29",
    ActionStatus: "Open",
    Priority: "High",
    Risks: ["Grid interconnection delay"],
    KeyDecisions: ["Confirmed 30kt/yr feedstock baseline"],
    TeamsScheduled: true,
  }),
  makeActivity({
    id: 2,
    ActivityID: "ACT-1002",
    ActivityType: "Task",
    ActivityDate: "2026-12-01T08:00:00.000Z",
    Subject: "Prepare investor briefing deck",
    Company: { Id: 2, Title: "Fjord Timber AB" },
    ActivityOwner: { Id: 2, Title: "Maren", Email: "maren@standardbio.no" },
    SharedWith: [{ Id: 1, Title: "Andreas", Email: "andreas@standardbio.no" }],
    ActionRequired: true,
    NextAction: "Finalize financial slides",
    NextActionDate: "2026-12-01",
    ActionStatus: "In Progress",
    Priority: "Urgent",
  }),
  makeActivity({
    id: 3,
    ActivityID: "ACT-1003",
    ActivityType: "Phone Call",
    ActivityDate: "2026-10-15T14:00:00.000Z",
    Subject: "Initial intro call",
    ActivityDescription: "Discussed Nordic carbon removal certificates.",
    Company: { Id: 1, Title: "Nordic Bioenergy AS" },
    ActivityOwner: { Id: 1, Title: "Andreas", Email: "andreas@standardbio.no" },
    ActionStatus: "Completed",
    ActionOutcome: "Positive",
  }),
  makeActivity({
    id: 4,
    ActivityID: "ACT-1004",
    ActivityType: "Tradeshow",
    ActivityDate: "2026-12-10T09:00:00.000Z",
    Subject: "Nordic Biochar Summit",
    ActionStatus: "Planned",
    EventDetails: {
      location: "Stockholm Waterfront",
      organizer: "Nordic Biochar Network",
      website: null,
      objective: "Meet industrial offtakers",
      themes: ["CDR", "Pyrolysis"],
    },
  }),
];

const USER_SCOPE = { id: 1, email: "andreas@standardbio.no", title: "Andreas" };

describe("activity-query engine", () => {
  const rows = buildActivityReviewRows(SAMPLE_ACTIVITIES, COMPANIES, PIPELINES, NOW);

  it("resolves human deal name and contact name on review rows", () => {
    const meeting = rows.find((r) => r.activityId === "ACT-1001")!;
    assert.equal(meeting.dealLabel, "Oslo Biogas Expansion");
    assert.equal(meeting.dealCode, "OPP-042");
    assert.equal(meeting.contactLabel, "Ingrid Solberg");
    assert.equal(meeting.companyId, "CO-001");
  });

  it("includes completed activities in 'all' scope and partitions other scopes accurately", () => {
    const counts = computeScopeCounts(rows, "Andreas", USER_SCOPE);
    assert.equal(counts.all, 4);
    assert.equal(counts.all_open, 3);
    assert.equal(counts.completed, 1);
    // My Work includes Andreas's open Meeting (ACT-1001) AND Maren's Task shared with Andreas (ACT-1002)
    assert.equal(counts.my_work, 2);
  });

  it("supports multi-token full-field search across notes, contacts, deal names, IDs, and events", () => {
    const byDealAndNote = filterActivityReviewRows(
      rows,
      { ...DEFAULT_ACTIVITY_QUERY, search: "Oslo pyrolysis" },
      COMPANIES,
      "Andreas",
      USER_SCOPE,
      NOW,
    );
    assert.deepEqual(
      byDealAndNote.map((r) => r.activityId),
      ["ACT-1001"],
    );

    const byContact = filterActivityReviewRows(
      rows,
      { ...DEFAULT_ACTIVITY_QUERY, search: "Ingrid" },
      COMPANIES,
      "Andreas",
      USER_SCOPE,
      NOW,
    );
    assert.deepEqual(
      byContact.map((r) => r.activityId),
      ["ACT-1001"],
    );

    const byId = filterActivityReviewRows(
      rows,
      { ...DEFAULT_ACTIVITY_QUERY, search: "ACT-1003" },
      COMPANIES,
      "Andreas",
      USER_SCOPE,
      NOW,
    );
    assert.deepEqual(
      byId.map((r) => r.activityId),
      ["ACT-1003"],
    );

    const byEventLocation = filterActivityReviewRows(
      rows,
      { ...DEFAULT_ACTIVITY_QUERY, search: "Stockholm CDR" },
      COMPANIES,
      "Andreas",
      USER_SCOPE,
      NOW,
    );
    assert.deepEqual(
      byEventLocation.map((r) => r.activityId),
      ["ACT-1004"],
    );

    const byStructuredPrefix = filterActivityReviewRows(
      rows,
      { ...DEFAULT_ACTIVITY_QUERY, search: "type:phone status:completed" },
      COMPANIES,
      "Andreas",
      USER_SCOPE,
      NOW,
    );
    assert.deepEqual(
      byStructuredPrefix.map((r) => r.activityId),
      ["ACT-1003"],
    );
  });

  it("filters by facets: company, unlinked, owner special tokens, date ranges, and flags", () => {
    const unlinked = filterActivityReviewRows(
      rows,
      { ...DEFAULT_ACTIVITY_QUERY, companyId: COMPANY_UNLINKED },
      COMPANIES,
      "Andreas",
      USER_SCOPE,
      NOW,
    );
    assert.deepEqual(
      unlinked.map((r) => r.activityId),
      ["ACT-1004"],
    );

    const shared = filterActivityReviewRows(
      rows,
      { ...DEFAULT_ACTIVITY_QUERY, owners: [OWNER_SPECIAL.SHARED_WITH_ME] },
      COMPANIES,
      "Andreas",
      USER_SCOPE,
      NOW,
    );
    assert.deepEqual(
      shared.map((r) => r.activityId),
      ["ACT-1002"],
    );

    const withRisksAndTeams = filterActivityReviewRows(
      rows,
      { ...DEFAULT_ACTIVITY_QUERY, flags: ["has_risks", "teams_scheduled"] },
      COMPANIES,
      "Andreas",
      USER_SCOPE,
      NOW,
    );
    assert.deepEqual(
      withRisksAndTeams.map((r) => r.activityId),
      ["ACT-1001"],
    );

    const customRange = filterActivityReviewRows(
      rows,
      {
        ...DEFAULT_ACTIVITY_QUERY,
        datePreset: "custom",
        dateFrom: "2026-10-01",
        dateTo: "2026-10-31",
      },
      COMPANIES,
      "Andreas",
      USER_SCOPE,
      NOW,
    );
    assert.deepEqual(
      customRange.map((r) => r.activityId),
      ["ACT-1003"],
    );
  });

  it("sorts and groups rows cleanly", () => {
    const byDateDesc = sortActivityReviewRows(rows, { key: "activityDate", dir: "desc" }, "all");
    assert.deepEqual(
      byDateDesc.map((r) => r.activityId),
      ["ACT-1004", "ACT-1002", "ACT-1001", "ACT-1003"],
    );

    const byStatusGroups = groupActivityReviewRows(rows, "status", NOW);
    assert.ok(byStatusGroups.some((g) => g.label === "Completed" && g.rows.length === 1));
    assert.ok(byStatusGroups.some((g) => g.label === "Planned" && g.rows.length === 1));
  });

  it("round-trips full query state via URL params and maps legacy SmartAssist view params", () => {
    const initial = {
      ...DEFAULT_ACTIVITY_QUERY,
      scope: "all_open" as const,
      search: "biogas",
      types: ["Meeting" as const, "Task" as const],
      statuses: ["Open" as const],
      companyId: "CO-001",
      dateField: "due" as const,
      datePreset: "last_30d" as const,
      flags: ["has_risks" as const],
      sort: { key: "dueDate" as const, dir: "asc" as const },
      groupBy: "company" as const,
    };

    const params = serializeActivityQueryToSearchParams(initial, new URLSearchParams("mode=timeline"));
    assert.equal(params.get("mode"), "timeline");
    const parsed = parseActivityQueryFromSearchParams(params);
    assert.deepEqual(parsed, initial);

    // Legacy ?view=overdue maps cleanly
    const legacy = parseActivityQueryFromSearchParams(new URLSearchParams("view=overdue"));
    assert.equal(legacy.scope, "all_open");
    assert.equal(legacy.datePreset, "overdue");
  });

  it("generates AD-001 active filter chips for every constraining filter", () => {
    const chips = buildActivityFilterChips(
      {
        ...DEFAULT_ACTIVITY_QUERY,
        scope: "my_work",
        types: ["Meeting"],
        companyId: "CO-001",
        search: "workshop",
      },
      () => {},
      { companies: COMPANIES, pipelines: PIPELINES, contacts: [], projects: [] },
    );
    assert.deepEqual(
      chips.map((c) => `${c.label}: ${c.value}`),
      ["View: My Work", "Type: Meeting", "Company: Nordic Bioenergy AS", "Search: workshop"],
    );
  });
});
