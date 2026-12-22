import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  activityPresetForPath,
  documentsUrlForCompany,
  documentsUrlForPath,
} from "./add-document-intent";

describe("documentsUrlForPath", () => {
  it("jumps to the documents section on company and contact pages", () => {
    assert.equal(documentsUrlForPath("/companies/CO-1"), "/companies/CO-1#documents");
    assert.equal(documentsUrlForPath("/contacts/abc"), "/contacts/abc#documents");
  });

  it("opens the documents tab on opportunity and project pages", () => {
    assert.equal(
      documentsUrlForPath("/opportunities/xyz"),
      "/opportunities/xyz?view=work#documents",
    );
    assert.equal(
      documentsUrlForPath("/projects/p1"),
      "/projects/p1?view=work#documents",
    );
  });

  it("opens the documents library when no record is open", () => {
    assert.equal(documentsUrlForPath("/"), "/documents");
    assert.equal(documentsUrlForPath("/companies"), "/documents");
    assert.equal(documentsUrlForPath("/knowledge"), "/documents");
    assert.equal(documentsUrlForPath("/documents"), "/documents");
  });
});

describe("documentsUrlForCompany", () => {
  it("encodes the company id", () => {
    assert.equal(documentsUrlForCompany("CO 1"), "/companies/CO%201#documents");
  });
});

describe("activityPresetForPath", () => {
  it("presets company, contact, opportunity, or project from the open route", () => {
    assert.deepEqual(activityPresetForPath("/companies/CO-1"), {
      Company: { CompanyID: "CO-1" },
    });
    assert.deepEqual(activityPresetForPath("/contacts/CT-1"), {
      Contact: { ContactID: "CT-1" },
    });
    assert.deepEqual(activityPresetForPath("/opportunities/DL-1"), {
      Deal: { DealID: "DL-1" },
    });
    assert.deepEqual(activityPresetForPath("/projects/PR-1"), {
      ProjectId: "PR-1",
    });
    assert.deepEqual(activityPresetForPath("/activities"), {});
  });
});

