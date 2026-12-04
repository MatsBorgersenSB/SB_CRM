import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildActivityPatchFromCalendarEvent } from "./match-activity-calendar-event";
import type { Activity } from "@/types/activity";
import type { Company } from "@/types/company";

const companies: Company[] = [
  {
    id: 10,
    CompanyID: "CO-ALLTEC01",
    Title: "Alltec",
    Status: "Active",
    Domain: "alltec.no",
    contacts: [
      {
        id: 42,
        ContactID: "CT-3882FA21",
        Title: "Charles Lemercier",
        FirstName: "Charles",
        LastName: "Lemercier",
        Email: "charles@alltec.no",
        JobTitle: "Plant Manager",
      } as Company["contacts"][number],
    ],
    pipelineIds: [],
  } as unknown as Company,
];

const baseActivity: Activity = {
  id: 1,
  ActivityID: "ACT-1",
  ActivityType: "Meeting",
  ActivityDate: "2026-12-17T14:00:00.000Z",
  Subject: "Alltec Technical Review",
  ActivityDescription: "",
  Company: { Id: 10, Title: "Alltec" },
  Contact: null,
  Deal: null,
  ActivityOwner: null,
  ActionRequired: false,
  NextAction: "",
  NextActionDate: "",
  ActionStatus: "Planned",
  ActionOutcome: "",
};

describe("buildActivityPatchFromCalendarEvent (Reality First)", () => {
  it("links only known Contact Registry contacts with real IDs and never invents unmatched contacts", () => {
    const patch = buildActivityPatchFromCalendarEvent(
      baseActivity,
      {
        id: "evt-100",
        subject: "Alltec Technical Review",
        isOnlineMeeting: true,
        onlineMeeting: { joinUrl: "https://teams.microsoft.com/l/meetup-join/100" },
        start: { dateTime: "2026-12-17T14:00:00", timeZone: "UTC" },
        end: { dateTime: "2026-12-17T15:00:00", timeZone: "UTC" },
        attendees: [
          { type: "required", emailAddress: { address: "colleague@standard.bio", name: "Colleague" } },
          { type: "resource", emailAddress: { address: "room@standard.bio", name: "Room 1" } },
          { type: "required", emailAddress: { address: "charles@alltec.no", name: "Charles" } },
          { type: "required", emailAddress: { address: "stranger@unknown.org", name: "Stranger" } },
        ],
      },
      companies,
    );

    assert.deepEqual(patch.LinkedContactIds, ["CT-3882FA21"]);
    assert.equal(patch.LinkedContacts?.length, 1);
    assert.equal(patch.LinkedContacts?.[0]?.Id, 42);
    assert.equal(patch.Stakeholders?.length, 1);
    assert.equal(patch.Stakeholders?.[0]?.contactId, "CT-3882FA21");
    assert.equal(patch.DurationMinutes, 60);
  });
});
