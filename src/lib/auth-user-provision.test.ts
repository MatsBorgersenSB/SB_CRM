import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  accessRoleFromEnterprise,
  coerceStoredAccessRole,
  extractEmailDomain,
  isInternalEmail,
} from "./auth-user-provision";

describe("auth-user-provision helpers", () => {
  it("detects Standard Bio internal domains", () => {
    assert.equal(extractEmailDomain("Mats@Standard.Bio"), "standard.bio");
    assert.equal(isInternalEmail("mats@standard.bio"), true);
    assert.equal(isInternalEmail("person@partner.example"), false);
  });

  it("maps enterprise roles to SmartCRM tiers (REP = commercial)", () => {
    assert.equal(accessRoleFromEnterprise("ADMIN"), "superuser");
    assert.equal(accessRoleFromEnterprise("MANAGER"), "commercial");
    assert.equal(accessRoleFromEnterprise("REP"), "commercial");
  });

  it("prefers persisted accessRole over enterprise Role", () => {
    assert.equal(coerceStoredAccessRole("commercial", "ADMIN"), "commercial");
    assert.equal(coerceStoredAccessRole(null, "REP"), "commercial");
  });
});
