import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assertTrustedGraphBearerUrl,
  isTrustedGraphBearerUrl,
} from "./graph-url-safety";

describe("isTrustedGraphBearerUrl", () => {
  it("allows Microsoft Graph HTTPS hosts", () => {
    assert.equal(
      isTrustedGraphBearerUrl(
        "https://graph.microsoft.com/v1.0/me/messages/delta?$skiptoken=abc",
      ),
      true,
    );
    assert.equal(
      isTrustedGraphBearerUrl(
        "https://graph.microsoft.us/v1.0/me/mailFolders/inbox/messages",
      ),
      true,
    );
  });

  it("allows validated SharePoint tenant hosts", () => {
    assert.equal(
      isTrustedGraphBearerUrl(
        "https://contoso.sharepoint.com/sites/docs/_api/web",
      ),
      true,
    );
  });

  it("rejects arbitrary http(s) hosts and non-HTTPS schemes", () => {
    assert.equal(
      isTrustedGraphBearerUrl("https://evil.example/steal?token=1"),
      false,
    );
    assert.equal(
      isTrustedGraphBearerUrl("http://graph.microsoft.com/v1.0/me"),
      false,
    );
    assert.equal(isTrustedGraphBearerUrl("not-a-url"), false);
  });

  it("assertTrustedGraphBearerUrl throws on untrusted hosts", () => {
    assert.throws(
      () => assertTrustedGraphBearerUrl("https://attacker.example/odata"),
      /untrusted URL host/,
    );
  });
});
