import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canOpenStoredMailInOutlook,
  matchStoredMailForActivity,
  storedMailByActivityId,
  type StoredMailRecord,
} from "./commitment-mail-evidence";

function mail(partial: Partial<StoredMailRecord> & Pick<StoredMailRecord, "id">): StoredMailRecord {
  return {
    externalMessageId: partial.externalMessageId ?? `ext-${partial.id}`,
    conversationId: partial.conversationId ?? `conv-${partial.id}`,
    subject: partial.subject ?? "Subject",
    senderEmail: partial.senderEmail ?? "kai.toven@rise-pfi.no",
    recipientEmails: partial.recipientEmails ?? ["walter.aker@standard.bio"],
    sentAt: partial.sentAt ?? "2026-12-03T13:04:06.000Z",
    bodyPreview: partial.bodyPreview ?? "Hej Kai, Här kommer bilder till Bio4Metal!",
    mailboxEmail: partial.mailboxEmail ?? "walter.aker@standard.bio",
    ...partial,
  };
}

describe("matchStoredMailForActivity", () => {
  it("matches the CRM mail id stored on the activity", () => {
    const stored = mail({ id: "mail-33" });
    const match = matchStoredMailForActivity(
      { OutlookMessageId: "mail-33" },
      [stored, mail({ id: "other" })],
    );
    assert.equal(match?.id, "mail-33");
  });

  it("matches a Graph external id when that is what the activity stored", () => {
    const stored = mail({ id: "mail-33", externalMessageId: "AAMk-graph" });
    const match = matchStoredMailForActivity(
      { OutlookMessageId: "AAMk-graph" },
      [stored],
    );
    assert.equal(match?.id, "mail-33");
  });

  it("falls back to the latest stored message in the conversation", () => {
    const match = matchStoredMailForActivity(
      { OutlookConversationId: "thread-1" },
      [
        mail({ id: "old", conversationId: "thread-1", sentAt: "2026-12-01T10:00:00.000Z" }),
        mail({ id: "new", conversationId: "thread-1", sentAt: "2026-12-03T13:04:06.000Z" }),
      ],
    );
    assert.equal(match?.id, "new");
  });
});

describe("canOpenStoredMailInOutlook", () => {
  it("allows Outlook only when the signed-in person owns the mailbox", () => {
    const stored = mail({ id: "mail-33", mailboxEmail: "walter.aker@standard.bio" });
    assert.equal(canOpenStoredMailInOutlook(stored, "walter.aker@standard.bio"), true);
    assert.equal(canOpenStoredMailInOutlook(stored, "mats.borgersen@standard.bio"), false);
    assert.equal(canOpenStoredMailInOutlook(stored, undefined), false);
  });
});

describe("storedMailByActivityId", () => {
  it("keys stored mail by activity id", () => {
    const map = storedMailByActivityId(
      [{ ActivityID: "ACT-33", OutlookMessageId: "mail-33" }],
      [mail({ id: "mail-33", subject: "Walter Aker har delt mappen Bio4Metal Bilder med deg" })],
    );
    assert.equal(map["ACT-33"]?.subject, "Walter Aker har delt mappen Bio4Metal Bilder med deg");
    assert.equal(map["ACT-33"]?.mailboxEmail, "walter.aker@standard.bio");
  });
});
