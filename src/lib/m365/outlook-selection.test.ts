import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  mailboxHostUsesRestItemIds,
  messageIdVariants,
  outlookSelectionFingerprint,
  toEwsMessageId,
  toGraphRestMessageId,
} from "./outlook-selection";
import { isTrustedDialogMessageOrigin } from "../outlook-office";
import { isNonCanonicalVercelHost } from "../smartcrm-origin";

describe("outlookSelectionFingerprint", () => {
  it("changes when another mail is checked and the open item is gone", () => {
    const one = outlookSelectionFingerprint(null, null, ["a"]);
    const three = outlookSelectionFingerprint(null, null, ["a", "b", "c"]);
    assert.notEqual(one, three);
  });

  it("ignores order and blanks", () => {
    assert.equal(
      outlookSelectionFingerprint("open", "conv", ["b", "a", ""]),
      outlookSelectionFingerprint("open", "conv", ["a", "b"]),
    );
  });
});

describe("mailboxHostUsesRestItemIds", () => {
  it("keeps new Outlook and web ids as returned", () => {
    assert.equal(mailboxHostUsesRestItemIds("newOutlookWindows"), true);
    assert.equal(mailboxHostUsesRestItemIds("OutlookWebApp"), true);
    assert.equal(mailboxHostUsesRestItemIds("Outlook"), false);
  });
});

describe("toGraphRestMessageId", () => {
  it("converts EWS `/` and `+` into Graph REST v2.0 `-` and `_` so OData path segments do not split", () => {
    const ewsId =
      "AAMkAGI2/KJt9SYpIXXaFRwj5BwDMT+UmkxXUT7mCFMIgG+LCAAAAAAEFMAADMT+UmkxXUT7mCFMIgG+LCAAEetoTP8/AAA=";
    const restId =
      "AAMkAGI2-KJt9SYpIXXaFRwj5BwDMT_UmkxXUT7mCFMIgG_LCAAAAAAEFMAADMT_UmkxXUT7mCFMIgG_LCAAEetoTP8-AAA=";
    assert.equal(toGraphRestMessageId(ewsId), restId);
    assert.equal(toGraphRestMessageId(restId), restId);
    assert.equal(toEwsMessageId(restId), ewsId);
    assert.deepEqual(messageIdVariants(ewsId), [ewsId, restId]);
  });
});

describe("Outlook dialog origin guard & canonical host detection", () => {
  it("accepts only exact matching origins on DialogMessageReceived events", () => {
    assert.equal(
      isTrustedDialogMessageOrigin(
        { message: '{"type":"authenticated"}', origin: "https://sb-crm-seven.vercel.app" },
        "https://sb-crm-seven.vercel.app",
      ),
      true,
    );
    assert.equal(
      isTrustedDialogMessageOrigin(
        { message: '{"type":"authenticated"}', origin: "https://evil.example" },
        "https://sb-crm-seven.vercel.app",
      ),
      false,
    );
    assert.equal(
      isTrustedDialogMessageOrigin(
        { message: '{"type":"authenticated"}' },
        "https://sb-crm-seven.vercel.app",
      ),
      false,
    );
  });

  it("detects per-deployment Vercel hosts so browser sign-in redirects to canonical origin", () => {
    assert.equal(
      isNonCanonicalVercelHost("sb-j5d63jacv-mats-borgersen-s-projects.vercel.app"),
      true,
    );
    assert.equal(isNonCanonicalVercelHost("sb-crm-seven.vercel.app"), false);
    assert.equal(isNonCanonicalVercelHost("crm.standard.bio"), false);
    assert.equal(isNonCanonicalVercelHost("localhost:3000"), false);
  });
});
