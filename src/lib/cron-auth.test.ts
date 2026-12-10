import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertCronAuthorized } from "./cron-auth";

describe("assertCronAuthorized", () => {
  it("fails closed when CRON_SECRET is unset", () => {
    const env = process.env as Record<string, string | undefined>;
    const saved = env.CRON_SECRET;
    delete env.CRON_SECRET;
    try {
      const denied = assertCronAuthorized(new Request("http://localhost/api/cron/x"));
      assert.ok(denied);
      assert.equal(denied.status, 500);
    } finally {
      if (saved === undefined) delete env.CRON_SECRET;
      else env.CRON_SECRET = saved;
    }
  });

  it("rejects wrong secrets and accepts an exact Bearer match", () => {
    const env = process.env as Record<string, string | undefined>;
    const saved = env.CRON_SECRET;
    env.CRON_SECRET = "cron-test-secret";
    try {
      const bad = assertCronAuthorized(
        new Request("http://localhost/api/cron/x", {
          headers: { authorization: "Bearer wrong-secret" },
        }),
      );
      assert.ok(bad);
      assert.equal(bad.status, 401);

      const ok = assertCronAuthorized(
        new Request("http://localhost/api/cron/x", {
          headers: { authorization: "Bearer cron-test-secret" },
        }),
      );
      assert.equal(ok, null);

      const headerOk = assertCronAuthorized(
        new Request("http://localhost/api/cron/x", {
          headers: { "x-cron-secret": "cron-test-secret" },
        }),
      );
      assert.equal(headerOk, null);
    } finally {
      if (saved === undefined) delete env.CRON_SECRET;
      else env.CRON_SECRET = saved;
    }
  });
});
