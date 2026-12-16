import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  coerceOutlookSmtpAddress,
  isUsableCounterpartyEmail,
  isRelationshipPartyEmail,
  pickOutlookCounterparty,
  pickOutlookRelationshipParty,
} from "./outlook-counterparty";

describe("coerceOutlookSmtpAddress", () => {
  it("extracts SMTP from display-name angle brackets", () => {
    assert.equal(
      coerceOutlookSmtpAddress("Bjørn Moldskred <bjorn@carbonemergente.com>"),
      "bjorn@carbonemergente.com",
    );
  });

  it("keeps a bare SMTP address", () => {
    assert.equal(
      coerceOutlookSmtpAddress("Bjorn@CarbonEmergente.com"),
      "bjorn@carbonemergente.com",
    );
  });

  it("rejects Exchange DNs without @", () => {
    assert.equal(
      coerceOutlookSmtpAddress(
        "/o=ExchangeLabs/ou=Exchange Administrative Group/cn=Recipients/cn=bjorn",
      ),
      "",
    );
  });

  it("returns empty for blank input", () => {
    assert.equal(coerceOutlookSmtpAddress(""), "");
    assert.equal(coerceOutlookSmtpAddress(null), "");
    assert.equal(coerceOutlookSmtpAddress(undefined), "");
  });
});

describe("pickOutlookCounterparty", () => {
  const self = ["walter.aker@standard.bio"];

  it("prefers external From over mailbox owner To", () => {
    const picked = pickOutlookCounterparty({
      from: { email: "bjorn@carbonemergente.com", displayName: "Bjørn Moldskred" },
      recipients: [{ email: "walter.aker@standard.bio", displayName: "Walter Aker" }],
      selfEmails: self,
    });
    assert.equal(picked?.email, "bjorn@carbonemergente.com");
  });

  it("uses To when From is the mailbox owner (Sent Items)", () => {
    const picked = pickOutlookCounterparty({
      from: { email: "walter.aker@standard.bio", displayName: "Walter Aker" },
      recipients: [{ email: "bjorn@carbonemergente.com", displayName: "Bjørn" }],
      selfEmails: self,
    });
    assert.equal(picked?.email, "bjorn@carbonemergente.com");
  });

  it("skips Adobe Sign From", () => {
    assert.equal(
      isUsableCounterpartyEmail("noreply@adobesign.com", self),
      false,
    );
    const picked = pickOutlookCounterparty({
      from: { email: "noreply@adobesign.com" },
      recipients: [{ email: "bjorn@carbonemergente.com" }],
      selfEmails: self,
    });
    assert.equal(picked?.email, "bjorn@carbonemergente.com");
  });
});

describe("pickOutlookRelationshipParty", () => {
  const self = ["walter.aker@standard.bio"];

  it("returns Standard Bio colleague From when no external party exists", () => {
    assert.equal(
      isUsableCounterpartyEmail("bjorn.moldskred@standard.bio", self),
      false,
    );
    assert.equal(
      isRelationshipPartyEmail("bjorn.moldskred@standard.bio", self),
      true,
    );
    const picked = pickOutlookRelationshipParty({
      from: {
        email: "bjorn.moldskred@standard.bio",
        displayName: "Bjørn Moldskred",
      },
      recipients: [{ email: "walter.aker@standard.bio", displayName: "Walter" }],
      selfEmails: self,
    });
    assert.equal(picked?.email, "bjorn.moldskred@standard.bio");
  });

  it("still prefers an external contact over an internal colleague", () => {
    const picked = pickOutlookRelationshipParty({
      from: { email: "bjorn.moldskred@standard.bio" },
      recipients: [{ email: "sebastian@carbonemergente.com" }],
      selfEmails: self,
    });
    assert.equal(picked?.email, "sebastian@carbonemergente.com");
  });
});
