import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AUTHORITATIVE_MARKET_SOURCES } from "./sources";
import { extractMarketWatchCandidate } from "./extract";

describe("market watcher extractor", () => {
  const dkSource = AUTHORITATIVE_MARKET_SOURCES.find(
    (source) => source.id === "ens-dk-biochar-aid",
  )!;

  it("extracts a sourced candidate with deterministic fingerprint when keywords match", () => {
    const html = `
      <html>
        <head>
          <title>Pyrolysis & Biochar Support Scheme</title>
          <meta name="description" content="Updated tender calendar for the Danish biochar storage aid scheme." />
          <meta property="article:modified_time" content="2026-11-28T10:00:00Z" />
        </head>
        <body>
          <main>
            <p>The Danish Energy Agency opens applications for pyrolysis and biochar storage on agricultural soils in December 2026.</p>
          </main>
        </body>
      </html>
    `;
    const first = extractMarketWatchCandidate(dkSource, html, new Date("2026-12-01T12:00:00Z"));
    const second = extractMarketWatchCandidate(dkSource, html, new Date("2026-12-02T12:00:00Z"));

    assert.equal(first.relevant, true);
    assert.equal(second.relevant, true);
    if (first.relevant && second.relevant) {
      assert.equal(first.fingerprint, second.fingerprint);
      assert.equal(first.input.asOf, "2026-11-28");
      assert.equal(first.input.placeId, "denmark");
      assert.equal(first.input.originKind, "watcher");
      assert.ok(first.input.originRefId?.startsWith("watcher:ens-dk-biochar-aid:"));
      assert.ok(first.input.statement.includes("Danish biochar storage aid scheme"));
    }
  });

  it("rejects irrelevant pages without inventing facts", () => {
    const html = `
      <html>
        <head><title>General Contact Page</title></head>
        <body><p>Call our switchboard Monday through Friday between 9 and 15.</p></body>
      </html>
    `;
    const result = extractMarketWatchCandidate(dkSource, html);
    assert.equal(result.relevant, false);
  });
});
