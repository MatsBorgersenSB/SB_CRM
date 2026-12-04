import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  classifyEventSensitivity,
  computeRecurrenceInstanceKey,
  extractTeamsJoinUrl,
  graphEventAttendees,
  isSuggestionEligibleSensitivity,
} from "./calendar-event-rules";
import { isFreeMailDomain, isInternalEmail } from "@/lib/domain-rules";

describe("calendar-event-rules sensitivity policy", () => {
  it("excludes private and personal events everywhere", () => {
    assert.equal(classifyEventSensitivity("private"), "excluded");
    assert.equal(classifyEventSensitivity("personal"), "excluded");
    assert.equal(classifyEventSensitivity("PRIVATE"), "excluded");
    assert.equal(isSuggestionEligibleSensitivity("private"), false);
    assert.equal(isSuggestionEligibleSensitivity("personal"), false);
  });

  it("requires explicit confirmation for confidential and hides it from automatic suggestions", () => {
    assert.equal(classifyEventSensitivity("confidential"), "warn_confirm");
    assert.equal(isSuggestionEligibleSensitivity("confidential"), false);
  });

  it("allows normal or unset sensitivity", () => {
    assert.equal(classifyEventSensitivity("normal"), "eligible");
    assert.equal(classifyEventSensitivity(undefined), "eligible");
    assert.equal(isSuggestionEligibleSensitivity("normal"), true);
    assert.equal(isSuggestionEligibleSensitivity(null), true);
  });
});

describe("computeRecurrenceInstanceKey", () => {
  it("returns null for seriesMaster items (blocked in v1)", () => {
    assert.equal(
      computeRecurrenceInstanceKey({
        type: "seriesMaster",
        start: { dateTime: "2026-12-10T10:00:00", timeZone: "UTC" },
      }),
      null,
    );
  });

  it("returns 'single' for singleInstance events", () => {
    assert.equal(
      computeRecurrenceInstanceKey({
        type: "singleInstance",
        start: { dateTime: "2026-12-10T10:00:00", timeZone: "UTC" },
      }),
      "single",
    );
  });

  it("uses normalized originalStart for recurring occurrences and exceptions", () => {
    assert.equal(
      computeRecurrenceInstanceKey({
        type: "exception",
        originalStart: "2026-12-17T10:00:00Z",
        start: { dateTime: "2026-12-17T11:30:00", timeZone: "UTC" },
      }),
      "2026-12-17T10:00:00.000Z",
    );

    assert.equal(
      computeRecurrenceInstanceKey({
        type: "occurrence",
        start: { dateTime: "2026-12-24T10:00:00", timeZone: "UTC" },
      }),
      "2026-12-24T10:00:00.000Z",
    );
  });
});

describe("graphEventAttendees", () => {
  it("excludes Exchange resource mailboxes and deduplicates emails case-insensitively", () => {
    const attendees = graphEventAttendees({
      id: "evt-1",
      attendees: [
        {
          type: "resource",
          emailAddress: { address: "conf-oslo@standard.bio", name: "Oslo Room" },
        },
        {
          type: "required",
          emailAddress: { address: "AAR@standard.bio", name: "Arvid" },
          status: { response: "accepted" },
        },
        {
          type: "optional",
          emailAddress: { address: "aar@standard.bio", name: "Arvid Dup" },
        },
        {
          type: "required",
          emailAddress: { address: "client@alltec.no", name: "Charles" },
          status: { response: "tentativelyAccepted" },
        },
      ],
    });

    assert.equal(attendees.length, 2);
    assert.deepEqual(
      attendees.map((a) => a.email),
      ["aar@standard.bio", "client@alltec.no"],
    );
    assert.equal(attendees[0]?.responseStatus, "accepted");
  });
});

describe("extractTeamsJoinUrl", () => {
  it("prefers onlineMeeting.joinUrl and falls back to Teams URL in body", () => {
    assert.equal(
      extractTeamsJoinUrl({
        id: "evt-1",
        onlineMeeting: { joinUrl: "https://teams.microsoft.com/l/meetup-join/abc" },
      }),
      "https://teams.microsoft.com/l/meetup-join/abc",
    );
    assert.equal(
      extractTeamsJoinUrl({
        id: "evt-2",
        bodyPreview: "Join at https://teams.microsoft.com/l/meetup-join/xyz&amp;p=1 now",
      }),
      "https://teams.microsoft.com/l/meetup-join/xyz&p=1",
    );
  });
});

describe("domain-rules internal & freemail classification", () => {
  it("treats @standard.bio as internal and detects freemail domains", () => {
    assert.equal(isInternalEmail("alice@standard.bio"), true);
    assert.equal(isInternalEmail("bob@standardbio.no"), true);
    assert.equal(isInternalEmail("charles@alltec.no"), false);
    assert.equal(isFreeMailDomain("gmail.com"), true);
    assert.equal(isFreeMailDomain("person@outlook.com"), true);
    assert.equal(isFreeMailDomain("alltec.no"), false);
  });
});
