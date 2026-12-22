import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  suggestCompanyFromFileName,
  suggestCompanyFromFiles,
} from "./document-library-owner";

const companies = [
  { CompanyID: "CO-1009", Title: "DorsetGM" },
  { CompanyID: "CO-1010", Title: "Dorset" },
  { CompanyID: "CO-2001", Title: "Asplanviak" },
];

describe("suggestCompanyFromFileName", () => {
  it("picks the longest unique company title in the filename", () => {
    assert.deepEqual(
      suggestCompanyFromFileName("DorsetGM quotation S02325.pdf", companies),
      { CompanyID: "CO-1009", Title: "DorsetGM" },
    );
  });

  it("returns null when no registry name is present", () => {
    assert.equal(
      suggestCompanyFromFileName("scan-001.pdf", companies),
      null,
    );
  });

  it("returns null when two companies match equally", () => {
    assert.equal(
      suggestCompanyFromFileName("quote.pdf", [
        { CompanyID: "CO-1", Title: "Acme" },
        { CompanyID: "CO-2", Title: "Acme" },
      ]),
      null,
    );
  });
});

describe("suggestCompanyFromFiles", () => {
  it("returns the company when every matched file agrees", () => {
    assert.deepEqual(
      suggestCompanyFromFiles(
        ["DorsetGM S02325.pdf", "notes.pdf"],
        companies,
      ),
      { CompanyID: "CO-1009", Title: "DorsetGM" },
    );
  });

  it("returns null when files point at different companies", () => {
    assert.equal(
      suggestCompanyFromFiles(
        ["DorsetGM quote.pdf", "Asplanviak NDA.pdf"],
        companies,
      ),
      null,
    );
  });
});
