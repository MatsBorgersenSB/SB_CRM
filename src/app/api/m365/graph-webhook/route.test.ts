import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { matchesClientState } from "./client-state";

describe("matchesClientState", () => {
  it("accepts identical clientState values", () => {
    assert.equal(matchesClientState("secret-token", "secret-token"), true);
  });

  it("rejects mismatched values of equal length", () => {
    assert.equal(matchesClientState("secret-token", "secret-tokem"), false);
  });

  it("rejects mismatched values of different length without throwing", () => {
    assert.equal(matchesClientState("short", "much-longer-value"), false);
  });

  it("rejects empty provided against non-empty expected", () => {
    assert.equal(matchesClientState("secret", ""), false);
  });
});
