import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildCompleteCommitmentPatch } from "./complete-commitment";
import type { Activity } from "@/types/activity";

function activity(partial: Partial<Activity> = {}): Activity {
  return {
    id: 1,
    ActivityID: "ACT-33",
    Title: "Rise PFI follow-up",
    ActivityType: "Follow-up",
    ActivityDate: "2026-12-22",
    ActivityDescription: "Promised a reply.",
    NextAction: "Send the PFI note",
    ActionStatus: "Open",
    ActionRequired: true,
    AgreedActions: [{ text: "Send the PFI note", status: "Open" }],
    ...partial,
  } as Activity;
}

describe("buildCompleteCommitmentPatch cancel", () => {
  it("stops further action and keeps the reason", () => {
    const patch = buildCompleteCommitmentPatch(activity(), {
      mode: "cancel",
      outcomeNote: "Customer withdrew the ask.",
      actorLabel: "Mats",
    });
    assert.equal(patch.ActionStatus, "Cancelled");
    assert.equal(patch.ActionRequired, false);
    assert.match(patch.ActivityDescription ?? "", /Customer withdrew the ask/);
    assert.equal(patch.AgreedActions?.[0]?.status, "Cancelled");
  });
});
