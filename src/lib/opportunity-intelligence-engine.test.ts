import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  detectDealRisks,
  findCompanyForDeal,
} from "./opportunity-intelligence-engine";
import type { Company } from "@/types/company";
import type { PipelineRow } from "@/types/pipeline";

function company(
  partial: Pick<Company, "Title" | "CompanyID"> &
    Partial<Pick<Company, "pipelineIds" | "ownedPipelineIds" | "CompanyTypes">>,
): Company {
  return {
    id: 1,
    Title: partial.Title,
    CompanyID: partial.CompanyID,
    code: partial.CompanyID,
    ParentCompany: null,
    Domain: "",
    Industry: "Other",
    Status: "Active",
    CompanyTypes: partial.CompanyTypes,
    AccountOwner: null,
    Phone: "",
    Email: "",
    AddressLine1: "",
    AddressLine2: "",
    PostalCode: "",
    City: "",
    Country: null,
    pipelineIds: partial.pipelineIds ?? [],
    ownedPipelineIds: partial.ownedPipelineIds,
    contacts: [],
  };
}

describe("detectDealRisks — Reality First", () => {
  it("never shows the 999-day sentinel when a deal has no activity at all", () => {
    const deal = { id: "PL-1", status: "Prospecting" } as unknown as PipelineRow;
    const risks = detectDealRisks(deal, undefined, [], 50, "Stalled");
    const silence = risks.find((risk) => risk.type === "silence_risk");
    assert.ok(silence, "a deal with no activity is a silence risk");
    assert.doesNotMatch(silence.detail, /999/);
    assert.match(silence.detail, /no deal activity has been recorded/i);
  });
});

describe("findCompanyForDeal — account is the owning client", () => {
  const dealId = "060f8873-f8b3-4606-8c6c-ccfa5416a9fa";
  const consultant = company({
    Title: "Asplanviak",
    CompanyID: "CO-1115",
    CompanyTypes: ["Consultant"],
    pipelineIds: [dealId],
    ownedPipelineIds: [],
  });
  const client = company({
    Title: "LILLESTRØM KOMMUNE KLIMA OG INFRASTRUKTUR",
    CompanyID: "CO-1116",
    CompanyTypes: ["Prospect"],
    pipelineIds: [dealId],
    ownedPipelineIds: [dealId],
  });
  const deal = {
    id: dealId,
    code: "PL-1050",
    ClientLookup: "LILLESTRØM KOMMUNE KLIMA OG INFRASTRUKTUR",
  } as PipelineRow;

  it("returns the owning client when a consultant is also linked and listed first", () => {
    const resolved = findCompanyForDeal(dealId, [consultant, client], deal);
    assert.equal(resolved?.CompanyID, "CO-1116");
    assert.equal(resolved?.Title, "LILLESTRØM KOMMUNE KLIMA OG INFRASTRUKTUR");
  });

  it("falls back to ClientLookup when owned pipeline ids are missing", () => {
    const resolved = findCompanyForDeal(
      dealId,
      [
        { ...consultant, ownedPipelineIds: undefined },
        { ...client, ownedPipelineIds: undefined },
      ],
      deal,
    );
    assert.equal(resolved?.CompanyID, "CO-1116");
  });
});
