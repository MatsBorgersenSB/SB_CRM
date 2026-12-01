import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeMarketFactImpact,
  daysUntilMarketFactDeadline,
  isMarketFactStale,
  isMarketFactWindowActive,
  marketFactsForDeal,
  marketFactStaleReason,
  placesForCountry,
  resolveMarketFacts,
  searchMarketFacts,
} from "./market-facts";

const confirmed = resolveMarketFacts({
  "dk-soil-storage-aid": "confirmed",
  "dk-bid-cap": "confirmed",
  "eu-biochar-certification": "confirmed",
  "se-sewage-sludge": "confirmed",
  "se-metallurgical-biocarbon": "confirmed",
  "eu-few-furnaces": "confirmed",
});

describe("market facts", () => {
  it("returns Danish aid for a Danish biochar question and leaves Sweden out", () => {
    const result = searchMarketFacts("Danish biochar aid", confirmed);
    assert.deepEqual(
      result.confirmed.map((fact) => fact.id),
      ["dk-soil-storage-aid", "dk-bid-cap"],
    );
    assert.equal(result.pending.length, 0);
  });

  it("holds an unconfirmed card out of the answer", () => {
    const facts = resolveMarketFacts({});
    const result = searchMarketFacts("Danish biochar aid", facts);
    assert.equal(result.confirmed.length, 0);
    assert.equal(result.pending[0]?.id, "dk-soil-storage-aid");
  });

  it("shows Europe cards on a Norwegian deal and withholds the Danish aid", () => {
    const rows = marketFactsForDeal(confirmed, {
      country: "Norway",
      feedstock: "forest residue",
      industry: "Energy",
    });
    const ids = rows.map((fact) => fact.id);
    assert.ok(ids.includes("eu-biochar-certification"));
    assert.ok(ids.includes("eu-few-furnaces"));
    assert.ok(!ids.includes("dk-soil-storage-aid"));
    assert.ok(!ids.includes("se-sewage-sludge"));
  });

  it("shows the sludge card only when the Swedish deal is about sludge", () => {
    const metal = marketFactsForDeal(confirmed, {
      country: "Sweden",
      feedstock: "forest residue",
      industry: "Metals & Mining",
    });
    assert.ok(metal.some((fact) => fact.id === "se-metallurgical-biocarbon"));
    assert.ok(!metal.some((fact) => fact.id === "se-sewage-sludge"));

    const sludge = marketFactsForDeal(confirmed, {
      country: "Sweden",
      feedstock: "sewage sludge",
      industry: "Utilities",
    });
    assert.ok(sludge.some((fact) => fact.id === "se-sewage-sludge"));
    assert.ok(sludge.some((fact) => fact.id === "dk-soil-storage-aid") === false);
  });

  it("maps non-Nordic European countries to Europe facts without leaking Nordic aid", () => {
    assert.deepEqual(placesForCountry("Germany"), ["europe"]);
    assert.deepEqual(placesForCountry("NL"), ["europe"]);
    assert.deepEqual(placesForCountry("Unknownland", "Europe"), ["europe"]);

    const german = marketFactsForDeal(confirmed, {
      country: "Germany",
      feedstock: "wood chips",
      industry: "Energy",
    });
    const ids = german.map((fact) => fact.id);
    assert.ok(ids.includes("eu-biochar-certification"));
    assert.ok(ids.includes("eu-few-furnaces"));
    assert.ok(!ids.includes("dk-soil-storage-aid"));
  });

  it("ranks country-specific facts ahead of Europe-wide facts for Danish deals", () => {
    const danish = marketFactsForDeal(confirmed, {
      country: "Denmark",
      feedstock: "biogas digestate",
      industry: "Biogas",
    });
    assert.equal(danish[0]?.placeId, "denmark");
    assert.ok(danish.some((fact) => fact.id === "eu-biochar-certification"));
  });

  it("computes affected open deals and sell-to companies for a market fact", () => {
    const dkAid = confirmed.find((fact) => fact.id === "dk-soil-storage-aid")!;
    const impact = computeMarketFactImpact(
      dkAid,
      [
        {
          id: "deal-dk-open",
          assetName: "Jutland Biogas Pyrolysis",
          companyId: "comp-dk",
          feedstock: "digestate",
        },
        {
          id: "deal-dk-closed",
          assetName: "Closed DK Plant",
          companyId: "comp-dk",
          isClosed: true,
        },
        {
          id: "deal-no-open",
          assetName: "Bergen Wood",
          companyId: "comp-no",
        },
      ],
      [
        { id: "comp-dk", name: "Jutland Biogas A/S", country: "Denmark", isSellTo: true },
        { id: "comp-dk-supplier", name: "DK Valve Supplier", country: "Denmark", isSellTo: false },
        { id: "comp-no", name: "Bergen Energi AS", country: "Norway", isSellTo: true },
      ],
    );
    assert.deepEqual(
      impact.deals.map((deal) => deal.id),
      ["deal-dk-open"],
    );
    assert.equal(impact.sellToCompanyCount, 1);
    assert.deepEqual(impact.sellToCompanyNames, ["Jutland Biogas A/S"]);
  });

  it("flags active commercial windows before deadline and ignores expired ones", () => {
    const dkAid = confirmed.find((fact) => fact.id === "dk-soil-storage-aid")!;
    const dec2026 = new Date("2026-12-01T12:00:00Z");
    const days = daysUntilMarketFactDeadline(dkAid, dec2026);
    assert.ok(days !== null && days > 100 && days <= 125);
    assert.equal(isMarketFactWindowActive(dkAid, dec2026, 180), true);

    const may2027 = new Date("2027-05-01T12:00:00Z");
    assert.equal(isMarketFactWindowActive(dkAid, may2027, 180), false);
  });

  it("detects stale facts after expiry or >180 days since verification", () => {
    const dkAid = confirmed.find((fact) => fact.id === "dk-soil-storage-aid")!;
    const dec2026 = new Date("2026-12-01T12:00:00Z");
    assert.equal(isMarketFactStale(dkAid, dec2026), false);

    const may2027 = new Date("2027-05-01T12:00:00Z");
    assert.equal(isMarketFactStale(dkAid, may2027), true);
    assert.ok(marketFactStaleReason(dkAid, may2027)?.includes("Window closed"));

    const seSludge = confirmed.find((fact) => fact.id === "se-sewage-sludge")!;
    assert.equal(isMarketFactStale(seSludge, dec2026), true);
    assert.ok(marketFactStaleReason(seSludge, dec2026)?.includes("Last verified"));
  });
});
