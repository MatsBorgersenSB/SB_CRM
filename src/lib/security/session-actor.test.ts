import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  stripUntrustedIdentityHeaders,
  applyTrustedRoleHeader,
  UNTRUSTED_IDENTITY_HEADERS,
} from "./trusted-role-header";
import { AUTH_ROLE_HEADER } from "@/types/auth";

describe("stripUntrustedIdentityHeaders", () => {
  it("removes all spoofable identity and role headers", () => {
    const headers = new Headers({
      [AUTH_ROLE_HEADER]: "superuser",
      "x-smartcrm-role": "admin",
      "x-sb-user-id": "999",
      "x-sb-user-email": "attacker@evil.example",
      "x-sb-user-name": "Attacker",
      "x-pathname": "/api/notifications",
    });

    stripUntrustedIdentityHeaders(headers);

    for (const name of UNTRUSTED_IDENTITY_HEADERS) {
      assert.equal(headers.get(name), null);
    }
    assert.equal(headers.get("x-pathname"), "/api/notifications");
  });
});

describe("applyTrustedRoleHeader", () => {
  it("strips client role then writes only a verified session role", () => {
    const headers = new Headers({
      [AUTH_ROLE_HEADER]: "superuser",
      "x-sb-user-email": "attacker@evil.example",
    });
    applyTrustedRoleHeader(headers, "engineer");
    assert.equal(headers.get(AUTH_ROLE_HEADER), "engineer");
    assert.equal(headers.get("x-sb-user-email"), null);
  });
});
