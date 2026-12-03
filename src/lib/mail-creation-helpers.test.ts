import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  doesSentMessageMatchLoggedDraft,
  htmlToPlainTextPreview,
  isDraftComposeWebLink,
  isSmartCrmComposeExternalId,
  parseEmailAddressList,
  selectPrimaryContactId,
  SMARTCRM_COMPOSE_ID_PREFIX,
} from "./mail-creation-helpers";

describe("parseEmailAddressList", () => {
  it("parses comma, semicolon, display-name, and CC addresses into deduplicated lowercase lists", () => {
    const parsed = parseEmailAddressList({
      toEmail: "Anna Hansen <Anna@NordicBio.no>; bob@veas.no",
      toEmails: ["ANNA@nordicbio.no", "carol@gamma.no"],
      ccEmails: ["bob@veas.no", "Dan <dan@delta.no>", "invalid-email"],
    });

    assert.deepEqual(parsed.toEmails, [
      "anna@nordicbio.no",
      "bob@veas.no",
      "carol@gamma.no",
    ]);
    assert.deepEqual(parsed.ccEmails, ["dan@delta.no"]);
    assert.deepEqual(parsed.allRecipientEmails, [
      "anna@nordicbio.no",
      "bob@veas.no",
      "carol@gamma.no",
      "dan@delta.no",
    ]);
  });
});

describe("htmlToPlainTextPreview", () => {
  it("strips HTML tags, decodes entities, and enforces 2000-char limit", () => {
    const preview = htmlToPlainTextPreview(
      "<p>Hi Anna &amp; Bob,</p><p>Here&#39;s the update.</p>",
    );
    assert.equal(preview, "Hi Anna & Bob,\nHere's the update.");

    const long = htmlToPlainTextPreview(`<p>${"a".repeat(2500)}</p>`);
    assert.equal(long.length, 2000);
  });
});

describe("selectPrimaryContactId", () => {
  it("prefers explicit contact when matched, otherwise prefers external contacts over internal colleagues", () => {
    const contacts = [
      { id: "ct-internal", emails: ["colleague@standard.bio"], companyId: "co-sb" },
      { id: "ct-external-1", emails: ["anna@nordicbio.no"], companyId: "co-1" },
      { id: "ct-external-2", emails: ["bob@veas.no"], companyId: "co-2" },
    ];

    assert.equal(selectPrimaryContactId(contacts, "ct-external-2"), "ct-external-2");
    assert.equal(selectPrimaryContactId(contacts), "ct-external-1");
    assert.equal(
      selectPrimaryContactId([contacts[0]!]),
      "ct-internal",
    );
    assert.equal(selectPrimaryContactId([]), null);
  });
});

describe("doesSentMessageMatchLoggedDraft", () => {
  it("matches Graph draft by conversationId and compose webLink", () => {
    const now = new Date("2026-12-01T10:05:00Z");
    assert.equal(
      isDraftComposeWebLink(
        "https://outlook.office.com/mail/deeplink/compose/AAMk123?ItemID=AAMk123&exvsurl=1",
      ),
      true,
    );
    assert.equal(
      doesSentMessageMatchLoggedDraft({
        draft: {
          externalMessageId: "AAMkDraft",
          conversationId: "AAQkConv1",
          webLink:
            "https://outlook.office.com/mail/deeplink/compose/AAMkDraft?ItemID=AAMkDraft&exvsurl=1",
          subject: "Old subject",
          recipientEmails: ["anna@nordicbio.no"],
          sentAt: new Date("2026-12-01T10:00:00Z"),
        },
        sent: {
          conversationId: "AAQkConv1",
          subject: "Edited subject before send",
          recipientEmails: ["anna@nordicbio.no", "bob@veas.no"],
          sentAt: now,
        },
      }),
      true,
    );
  });

  it("matches deep-link fallback draft by recipient overlap, subject, and time window", () => {
    const extId = `${SMARTCRM_COMPOSE_ID_PREFIX}abc-123`;
    assert.equal(isSmartCrmComposeExternalId(extId), true);

    assert.equal(
      doesSentMessageMatchLoggedDraft({
        draft: {
          externalMessageId: extId,
          conversationId: extId,
          webLink: null,
          subject: "VEAS update",
          recipientEmails: ["anna@nordicbio.no"],
          sentAt: new Date("2026-12-01T10:00:00Z"),
        },
        sent: {
          conversationId: "AAQkRealConv",
          subject: "Re: VEAS update",
          recipientEmails: ["anna@nordicbio.no", "bob@veas.no"],
          sentAt: new Date("2026-12-01T10:15:00Z"),
        },
      }),
      true,
    );

    // Different subject should not collide
    assert.equal(
      doesSentMessageMatchLoggedDraft({
        draft: {
          externalMessageId: extId,
          conversationId: extId,
          webLink: null,
          subject: "VEAS update",
          recipientEmails: ["anna@nordicbio.no"],
          sentAt: new Date("2026-12-01T10:00:00Z"),
        },
        sent: {
          conversationId: "AAQkRealConv",
          subject: "Completely different topic",
          recipientEmails: ["anna@nordicbio.no"],
          sentAt: new Date("2026-12-01T10:15:00Z"),
        },
      }),
      false,
    );
  });
});
