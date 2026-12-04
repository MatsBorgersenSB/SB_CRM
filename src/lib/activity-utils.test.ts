import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  activityMatchesContact,
  getActivityDateGroup,
  matchesCompany,
  partitionEntityActivities,
} from "./activity-utils";
import { resolveActivityAttendeeEmails } from "./activity-attendees";
import type { Activity } from "@/types/activity";
import type { Company } from "@/types/company";

function makeActivity(overrides: Partial<Activity> = {}): Activity {
  return {
    id: 1,
    ActivityID: "ACT-1",
    ActivityType: "Meeting",
    ActivityDate: "2026-12-17T14:00:00.000Z",
    Subject: "Alltec × Standard Bio",
    ActivityDescription: "",
    Company: { Id: 1, Title: "Alltec" },
    Contact: null,
    Deal: null,
    ActivityOwner: null,
    ActionRequired: false,
    NextAction: "",
    NextActionDate: "",
    ActionStatus: "Planned",
    ActionOutcome: "",
    ...overrides,
  };
}

describe("activityMatchesContact", () => {
  const charles = {
    id: 42,
    FirstName: "Charles",
    LastName: "Lemercier",
    Title: "Charles Lemercier",
  };

  it("matches primary Contact by ContactID or display name", () => {
    assert.equal(
      activityMatchesContact(
        makeActivity({ Contact: { Id: 42, Title: "Charles Lemercier" } }),
        "CT-3882FA21",
        charles,
      ),
      true,
    );
  });

  it("matches secondary attendees in Stakeholders by contactId or name", () => {
    assert.equal(
      activityMatchesContact(
        makeActivity({
          Contact: { Id: 1, Title: "Someone Else" },
          Stakeholders: [{ name: "Charles Lemercier", role: "Plant Manager", contactId: "CT-3882FA21" }],
        }),
        "CT-3882FA21",
        charles,
      ),
      true,
    );

    assert.equal(
      activityMatchesContact(
        makeActivity({
          Contact: null,
          Stakeholders: [{ name: "charles lemercier", role: "Attendee" }],
        }),
        "CT-3882FA21",
        charles,
      ),
      true,
    );
  });

  it("matches LinkedContacts", () => {
    assert.equal(
      activityMatchesContact(
        makeActivity({
          Contact: null,
          LinkedContacts: [{ Id: 42, Title: "Charles Lemercier" }],
        }),
        "CT-3882FA21",
        charles,
      ),
      true,
    );
  });
});

describe("getActivityDateGroup", () => {
  it("places future dates in Upcoming instead of Last 7 Days", () => {
    const nextWeek = new Date(Date.now() + 7 * 86_400_000).toISOString();
    assert.equal(getActivityDateGroup(nextWeek), "Upcoming");
  });
});

describe("partitionEntityActivities", () => {
  it("splits open tasks, upcoming meetings, and completed activities cleanly", () => {
    const now = new Date("2026-12-03T12:00:00.000Z");
    const activities: Activity[] = [
      makeActivity({
        ActivityID: "ACT-1",
        ActivityType: "Teams Meeting",
        ActivityDate: "2026-12-17T14:00:00.000Z",
        ActionStatus: "Planned",
      }),
      makeActivity({
        ActivityID: "ACT-2",
        ActivityType: "Task",
        ActivityDate: "2026-12-01T09:00:00.000Z",
        ActionRequired: true,
        NextAction: "Send thermal demand questionnaire",
        NextActionDate: "2026-12-02",
        ActionStatus: "Open",
      }),
      makeActivity({
        ActivityID: "ACT-3",
        ActivityType: "Meeting",
        ActivityDate: "2026-11-28T10:00:00.000Z",
        ActionStatus: "Completed",
        Summary: "Initial site walk completed",
      }),
    ];

    const result = partitionEntityActivities(activities, now);
    assert.deepEqual(result.upcoming.map((a) => a.ActivityID), ["ACT-1"]);
    assert.deepEqual(result.openTasks.map((a) => a.ActivityID), ["ACT-2"]);
    assert.deepEqual(result.completed.map((a) => a.ActivityID), ["ACT-3"]);
    assert.equal(result.overdueCount, 1);
    assert.equal(result.nextUpcoming?.ActivityID, "ACT-1");
  });
});

describe("multi-company visibility & cross-company attendee resolution", () => {
  const companyA = {
    id: 1,
    CompanyID: "CO-ALPHA001",
    Title: "Alpha Bio",
    contacts: [
      {
        id: 101,
        ContactID: "CT-ALPHA001",
        Title: "Anna Alpha",
        FirstName: "Anna",
        LastName: "Alpha",
        Email: "anna@alpha.no",
      },
    ],
    pipelineIds: ["OPP-1"],
  } as unknown as Company;

  const companyB = {
    id: 2,
    CompanyID: "CO-BETA0002",
    Title: "Beta Energy",
    contacts: [
      {
        id: 202,
        ContactID: "CT-BETA0002",
        Title: "Bjorn Beta",
        FirstName: "Bjorn",
        LastName: "Beta",
        Email: "bjorn@beta.no",
      },
    ],
    pipelineIds: [],
  } as unknown as Company;

  it("matches activities across ExplicitCompanyIds, DerivedCompanyIds, and LinkedContactIds", () => {
    const multiMeeting = makeActivity({
      Company: { Id: 1, Title: "Alpha Bio" },
      LinkedContactIds: ["CT-ALPHA001", "CT-BETA0002"],
      ExplicitCompanyIds: ["CO-ALPHA001"],
      DerivedCompanyIds: ["CO-ALPHA001", "CO-BETA0002"],
    });

    assert.equal(matchesCompany(multiMeeting, "CO-ALPHA001", [companyA, companyB]), true);
    assert.equal(matchesCompany(multiMeeting, "CO-BETA0002", [companyA, companyB]), true);
    assert.equal(
      activityMatchesContact(multiMeeting, "CT-BETA0002", companyB.contacts[0]),
      true,
    );
  });

  it("resolves attendee emails across ALL companies, not just activity.Company", () => {
    const multiMeeting = makeActivity({
      Company: { Id: 1, Title: "Alpha Bio" },
      LinkedContactIds: ["CT-ALPHA001", "CT-BETA0002"],
    });
    const emails = resolveActivityAttendeeEmails(multiMeeting, [companyA, companyB]);
    assert.deepEqual(emails.sort(), ["anna@alpha.no", "bjorn@beta.no"]);
  });
});
