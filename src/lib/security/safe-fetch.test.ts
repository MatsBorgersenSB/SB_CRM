import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  SafeFetchError,
  assertSafeUrl,
  assertSafeUrlSync,
  hostMatchesAllowlist,
  isBlockedIp,
  isNonCanonicalIpHostname,
  isPublicHttpUrl,
  readResponseBodyLimited,
  safeFetch,
} from "./safe-fetch";

describe("isBlockedIp — IPv4 private / reserved CIDRs", () => {
  it("blocks loopback, RFC1918, link-local, CGNAT, multicast", () => {
    assert.equal(isBlockedIp("127.0.0.1"), true);
    assert.equal(isBlockedIp("10.0.0.8"), true);
    assert.equal(isBlockedIp("172.16.5.1"), true);
    assert.equal(isBlockedIp("192.168.1.20"), true);
    assert.equal(isBlockedIp("169.254.169.254"), true);
    assert.equal(isBlockedIp("100.64.1.1"), true);
    assert.equal(isBlockedIp("224.0.0.1"), true);
    assert.equal(isBlockedIp("0.0.0.0"), true);
  });

  it("allows ordinary public IPv4", () => {
    assert.equal(isBlockedIp("8.8.8.8"), false);
    assert.equal(isBlockedIp("1.1.1.1"), false);
    assert.equal(isBlockedIp("93.184.216.34"), false);
  });
});

describe("isBlockedIp — IPv6 private / reserved ranges", () => {
  it("blocks loopback, ULA, link-local, multicast, and IPv4-mapped metadata", () => {
    assert.equal(isBlockedIp("::1"), true);
    assert.equal(isBlockedIp("fc00::1"), true);
    assert.equal(isBlockedIp("fd12:3456:789a::1"), true);
    assert.equal(isBlockedIp("fe80::1"), true);
    assert.equal(isBlockedIp("ff02::1"), true);
    assert.equal(isBlockedIp("::ffff:127.0.0.1"), true);
    assert.equal(isBlockedIp("::ffff:169.254.169.254"), true);
    assert.equal(isBlockedIp("::ffff:a0a:a0a"), true); // 10.10.10.10
  });

  it("allows ordinary public IPv6", () => {
    assert.equal(isBlockedIp("2001:4860:4860::8888"), false);
  });
});

describe("assertSafeUrlSync — scheme and non-canonical hosts", () => {
  it("rejects non-http schemes and localhost", () => {
    assert.throws(() => assertSafeUrlSync("file:///etc/passwd"), SafeFetchError);
    assert.throws(() => assertSafeUrlSync("http://localhost/admin"), SafeFetchError);
    assert.throws(() => assertSafeUrlSync("http://169.254.169.254/latest"), SafeFetchError);
  });

  it("rejects decimal / hex / ambiguous IP host encodings", () => {
    assert.equal(isNonCanonicalIpHostname("2130706433"), true);
    assert.throws(() => assertSafeUrlSync("http://2130706433/"), SafeFetchError);
    assert.throws(() => assertSafeUrlSync("http://0x7f000001/"), SafeFetchError);
  });

  it("accepts public https URLs at the sync layer", () => {
    const url = assertSafeUrlSync("https://example.com/path");
    assert.equal(url.hostname, "example.com");
    assert.equal(isPublicHttpUrl("https://example.com/path"), true);
    assert.equal(isPublicHttpUrl("http://127.0.0.1/"), false);
  });
});

describe("hostMatchesAllowlist", () => {
  it("matches exact and wildcard webhook hosts", () => {
    assert.equal(hostMatchesAllowlist("hooks.slack.com", ["hooks.slack.com"]), true);
    assert.equal(
      hostMatchesAllowlist("contoso.webhook.office.com", ["*.webhook.office.com"]),
      true,
    );
    assert.equal(
      hostMatchesAllowlist("evil.example.com", ["*.webhook.office.com"]),
      false,
    );
  });
});

describe("assertSafeUrl — DNS resolution blocking", () => {
  it("blocks when DNS returns a private address", async () => {
    await assert.rejects(
      () =>
        assertSafeUrl("https://evil.example", {
          lookupAll: async () => [{ address: "169.254.169.254", family: 4 }],
        }),
      (error: unknown) =>
        error instanceof SafeFetchError && error.code === "SSRF_BLOCKED",
    );
  });

  it("allows when DNS returns only public addresses", async () => {
    const result = await assertSafeUrl("https://cdn.example", {
      lookupAll: async () => [{ address: "93.184.216.34", family: 4 }],
    });
    assert.equal(result.addresses[0]?.address, "93.184.216.34");
  });
});

describe("safeFetch — redirect-to-metadata SSRF", () => {
  it("rejects a public URL that 302-redirects to the metadata endpoint", async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async (input) => {
      calls += 1;
      const url = String(input);
      if (calls === 1) {
        assert.match(url, /https:\/\/public\.example\//);
        return new Response(null, {
          status: 302,
          headers: { Location: "http://169.254.169.254/latest/meta-data/" },
        });
      }
      throw new Error(`unexpected fetch: ${url}`);
    };

    await assert.rejects(
      () =>
        safeFetch("https://public.example/page", {
          fetchImpl,
          lookupAll: async () => [{ address: "93.184.216.34", family: 4 }],
          maxRedirects: 3,
          timeoutMs: 2_000,
        }),
      (error: unknown) =>
        error instanceof SafeFetchError && error.code === "SSRF_BLOCKED",
    );
    assert.equal(calls, 1);
  });

  it("strips Authorization on cross-origin redirects", async () => {
    const seenAuth: Array<string | null> = [];
    let calls = 0;
    const fetchImpl: typeof fetch = async (input, init) => {
      calls += 1;
      const headers = new Headers(init?.headers);
      seenAuth.push(headers.get("authorization"));
      if (calls === 1) {
        return new Response(null, {
          status: 302,
          headers: { Location: "https://other.example/next" },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    const result = await safeFetch("https://api.example/secure", {
      fetchImpl,
      lookupAll: async () => [{ address: "93.184.216.34", family: 4 }],
      headers: { Authorization: "Bearer secret-token" },
      maxRedirects: 3,
      maxBytes: 1_000,
    });

    assert.equal(seenAuth[0], "Bearer secret-token");
    assert.equal(seenAuth[1], null);
    assert.equal(result.response.status, 200);
  });
});

describe("readResponseBodyLimited — oversized body handling", () => {
  it("truncates streamed bodies at the byte cap", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("abcdefghij"));
        controller.enqueue(new TextEncoder().encode("klmnopqrst"));
        controller.close();
      },
    });
    const response = new Response(stream, { status: 200 });
    const body = await readResponseBodyLimited(response, 12, "truncate");
    assert.equal(new TextDecoder().decode(body), "abcdefghijkl");
    assert.equal(body.byteLength, 12);
  });

  it("rejects oversized bodies when overflow is reject", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(100));
        controller.close();
      },
    });
    const response = new Response(stream, { status: 200 });
    await assert.rejects(
      () => readResponseBodyLimited(response, 16, "reject"),
      (error: unknown) =>
        error instanceof SafeFetchError && error.code === "BODY_TOO_LARGE",
    );
  });
});
