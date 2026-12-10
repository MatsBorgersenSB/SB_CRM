import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { Agent, type RequestInit as UndiciRequestInit } from "undici";

export type SafeFetchProtocol = "http:" | "https:";

export type SafeFetchOptions = {
  method?: string;
  headers?: HeadersInit;
  body?: BodyInit | null;
  /** Abort / overall request timeout. Default 8_000. */
  timeoutMs?: number;
  /** Hard streamed body cap. Default 1_500_000. */
  maxBytes?: number;
  /** `truncate` keeps the first maxBytes; `reject` throws. Default `truncate`. */
  overflow?: "truncate" | "reject";
  /** Max redirect hops, each re-validated. Default 5. */
  maxRedirects?: number;
  /** Allowed URL schemes. Default `http:` + `https:`. */
  allowedProtocols?: SafeFetchProtocol[];
  /** When true, only `https:` is accepted (webhooks, tender env bases). */
  requireHttps?: boolean;
  /**
   * Exact host or `*.suffix` patterns (case-insensitive).
   * Enforced on the initial URL and every redirect hop.
   */
  allowHosts?: string[];
  signal?: AbortSignal;
  /** Test seam: replace DNS resolution. */
  lookupAll?: (hostname: string) => Promise<Array<{ address: string; family: number }>>;
  /** Test seam: replace fetch (skips undici IP pinning). */
  fetchImpl?: typeof fetch;
};

export type SafeFetchResult = {
  response: Response;
  finalUrl: string;
  body: Uint8Array;
};

export class SafeFetchError extends Error {
  readonly code:
    | "INVALID_URL"
    | "SSRF_BLOCKED"
    | "REDIRECT_LIMIT"
    | "BODY_TOO_LARGE"
    | "FETCH_FAILED";

  constructor(
    code: SafeFetchError["code"],
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "SafeFetchError";
    this.code = code;
  }
}

const DEFAULT_TIMEOUT_MS = 8_000;
const DEFAULT_MAX_BYTES = 1_500_000;
const DEFAULT_MAX_REDIRECTS = 5;

const SENSITIVE_HEADER_NAMES = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "cookie2",
  "x-api-key",
  "api-key",
  "apikey",
  "ocp-apim-subscription-key",
]);

const blockedRanges = (() => {
  const list = new BlockList();
  // IPv4 special-use / private
  list.addAddress("0.0.0.0", "ipv4");
  list.addSubnet("0.0.0.0", 8, "ipv4"); // "this" network
  list.addSubnet("10.0.0.0", 8, "ipv4"); // RFC1918
  list.addSubnet("100.64.0.0", 10, "ipv4"); // carrier-grade NAT
  list.addSubnet("127.0.0.0", 8, "ipv4"); // loopback
  list.addSubnet("169.254.0.0", 16, "ipv4"); // link-local / cloud metadata
  list.addSubnet("172.16.0.0", 12, "ipv4"); // RFC1918
  list.addSubnet("192.0.0.0", 24, "ipv4"); // IETF protocol
  list.addSubnet("192.0.2.0", 24, "ipv4"); // TEST-NET-1
  list.addSubnet("192.168.0.0", 16, "ipv4"); // RFC1918
  list.addSubnet("198.18.0.0", 15, "ipv4"); // benchmarking
  list.addSubnet("198.51.100.0", 24, "ipv4"); // TEST-NET-2
  list.addSubnet("203.0.113.0", 24, "ipv4"); // TEST-NET-3
  list.addSubnet("224.0.0.0", 4, "ipv4"); // multicast
  list.addSubnet("240.0.0.0", 4, "ipv4"); // reserved
  list.addAddress("255.255.255.255", "ipv4");

  // IPv6 special-use / private
  list.addAddress("::", "ipv6");
  list.addAddress("::1", "ipv6");
  list.addSubnet("fc00::", 7, "ipv6"); // unique local
  list.addSubnet("fe80::", 10, "ipv6"); // link-local
  list.addSubnet("ff00::", 8, "ipv6"); // multicast
  list.addSubnet("2001:db8::", 32, "ipv6"); // documentation
  return list;
})();

const IPV4_MAPPED = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;
const IPV4_MAPPED_HEX = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i;

function stripBrackets(hostname: string): string {
  return hostname.startsWith("[") && hostname.endsWith("]")
    ? hostname.slice(1, -1)
    : hostname;
}

function normalizeIp(ip: string): string {
  return stripBrackets(ip).trim().toLowerCase().replace(/^:ffff:/, "::ffff:");
}

/** True when an IP literal is loopback / private / link-local / CGNAT / multicast / reserved. */
export function isBlockedIp(ip: string): boolean {
  const normalized = normalizeIp(ip);
  const family = isIP(normalized);
  if (family === 4) {
    return blockedRanges.check(normalized, "ipv4");
  }
  if (family === 6) {
    const dotted = IPV4_MAPPED.exec(normalized);
    if (dotted) return blockedRanges.check(dotted[1], "ipv4");

    const hexMapped = IPV4_MAPPED_HEX.exec(normalized);
    if (hexMapped) {
      const hi = Number.parseInt(hexMapped[1], 16);
      const lo = Number.parseInt(hexMapped[2], 16);
      const embedded = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
      return blockedRanges.check(embedded, "ipv4");
    }

    return blockedRanges.check(normalized, "ipv6");
  }
  return true;
}

/**
 * Reject non-canonical IP host encodings used to bypass dotted-quad checks
 * (decimal, hex, octal-ish dotted forms that `isIP` does not accept).
 */
export function isNonCanonicalIpHostname(hostname: string): boolean {
  const host = stripBrackets(hostname).trim().toLowerCase();
  if (!host || isIP(host)) return false;
  if (/^\d+$/.test(host)) return true; // decimal IPv4 e.g. 2130706433
  if (/^0x[0-9a-f]+$/i.test(host)) return true;
  if (/^[\d.]+$/.test(host)) return true; // octal / ambiguous dotted
  if (/^[\d.a-fx]+$/i.test(host) && host.includes("0x")) return true;
  return false;
}

export function hostMatchesAllowlist(hostname: string, patterns: string[]): boolean {
  const host = stripBrackets(hostname).trim().toLowerCase().replace(/\.$/, "");
  for (const pattern of patterns) {
    const raw = pattern.trim().toLowerCase();
    if (!raw) continue;
    if (raw.startsWith("*.")) {
      const apex = raw.slice(2);
      if (!apex) continue;
      if (host === apex) return true;
      if (host.endsWith(`.${apex}`)) return true;
      continue;
    }
    if (host === raw) return true;
  }
  return false;
}

function assertProtocol(url: URL, options: SafeFetchOptions): void {
  const allowed: SafeFetchProtocol[] = options.requireHttps
    ? ["https:"]
    : (options.allowedProtocols ?? ["http:", "https:"]);
  if (!allowed.includes(url.protocol as SafeFetchProtocol)) {
    throw new SafeFetchError(
      "SSRF_BLOCKED",
      `Protocol not allowed: ${url.protocol}`,
    );
  }
}

function assertHostPolicy(url: URL, options: SafeFetchOptions): void {
  const host = stripBrackets(url.hostname);
  if (!host) {
    throw new SafeFetchError("INVALID_URL", "URL hostname is required");
  }
  if (host.endsWith(".local") || host.endsWith(".internal") || host === "localhost") {
    throw new SafeFetchError("SSRF_BLOCKED", `Blocked hostname: ${host}`);
  }
  if (isNonCanonicalIpHostname(host)) {
    throw new SafeFetchError(
      "SSRF_BLOCKED",
      `Blocked non-canonical IP hostname: ${host}`,
    );
  }
  if (options.allowHosts && options.allowHosts.length > 0) {
    if (!hostMatchesAllowlist(host, options.allowHosts)) {
      throw new SafeFetchError("SSRF_BLOCKED", `Host not in allowlist: ${host}`);
    }
  }
  if (isIP(host) && isBlockedIp(host)) {
    throw new SafeFetchError("SSRF_BLOCKED", `Blocked address: ${host}`);
  }
}

/** Sync scheme/host/literal-IP checks (no DNS). */
export function assertSafeUrlSync(rawUrl: string, options: SafeFetchOptions = {}): URL {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch (cause) {
    throw new SafeFetchError("INVALID_URL", `Invalid URL: ${rawUrl}`, { cause });
  }
  assertProtocol(url, options);
  assertHostPolicy(url, options);
  return url;
}

async function defaultLookupAll(
  hostname: string,
): Promise<Array<{ address: string; family: number }>> {
  const results = await dnsLookup(hostname, { all: true, verbatim: true });
  return results.map((row) => ({ address: row.address, family: row.family }));
}

/** Resolve hostname and reject if any address is private/reserved. */
export async function assertSafeUrl(
  rawUrl: string,
  options: SafeFetchOptions = {},
): Promise<{ url: URL; addresses: Array<{ address: string; family: 4 | 6 }> }> {
  const url = assertSafeUrlSync(rawUrl, options);
  const host = stripBrackets(url.hostname);

  if (isIP(host)) {
    const family = isIP(host) as 4 | 6;
    return { url, addresses: [{ address: host, family }] };
  }

  const lookupAll = options.lookupAll ?? defaultLookupAll;
  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await lookupAll(host);
  } catch (cause) {
    throw new SafeFetchError("SSRF_BLOCKED", `DNS lookup failed for ${host}`, {
      cause,
    });
  }

  if (!resolved.length) {
    throw new SafeFetchError("SSRF_BLOCKED", `No DNS records for ${host}`);
  }

  const addresses: Array<{ address: string; family: 4 | 6 }> = [];
  for (const row of resolved) {
    const family = row.family === 6 ? 6 : 4;
    if (isBlockedIp(row.address)) {
      throw new SafeFetchError(
        "SSRF_BLOCKED",
        `Blocked resolved address ${row.address} for ${host}`,
      );
    }
    addresses.push({ address: row.address, family });
  }

  return { url, addresses };
}

/**
 * Lightweight sync public-URL check for stored / parsed values.
 * Does not perform DNS — use {@link assertSafeUrl} / {@link safeFetch} before fetching.
 */
export function isPublicHttpUrl(value: string, options: SafeFetchOptions = {}): boolean {
  try {
    assertSafeUrlSync(value, options);
    return true;
  } catch {
    return false;
  }
}

export function sanitizeHttpUrl(
  value: string | null | undefined,
  options: SafeFetchOptions = {},
): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    return assertSafeUrlSync(trimmed, options).toString();
  } catch {
    return null;
  }
}

function headersToRecord(headers?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  const normalized = new Headers(headers);
  normalized.forEach((value, key) => {
    out[key] = value;
  });
  return out;
}

function stripSensitiveHeaders(
  headers: Record<string, string>,
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (SENSITIVE_HEADER_NAMES.has(key.toLowerCase())) continue;
    next[key] = value;
  }
  return next;
}

function sameOrigin(a: URL, b: URL): boolean {
  return a.protocol === b.protocol && a.hostname === b.hostname && a.port === b.port;
}

function createPinnedAgent(
  addresses: Array<{ address: string; family: 4 | 6 }>,
): Agent {
  return new Agent({
    connect: {
      lookup(_hostname, _options, callback) {
        if (addresses.length === 1) {
          callback(null, addresses[0].address, addresses[0].family);
          return;
        }
        callback(
          null,
          addresses.map((row) => ({ address: row.address, family: row.family })),
        );
      },
    },
  });
}

/** Stream a response body with a hard byte cap before full buffering. */
export async function readResponseBodyLimited(
  response: Response,
  maxBytes: number,
  overflow: "truncate" | "reject" = "truncate",
): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader) {
    const fallback = new Uint8Array(await response.arrayBuffer());
    if (fallback.byteLength > maxBytes) {
      if (overflow === "reject") {
        throw new SafeFetchError(
          "BODY_TOO_LARGE",
          `Response body exceeds ${maxBytes} bytes`,
        );
      }
      return fallback.slice(0, maxBytes);
    }
    return fallback;
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.byteLength) continue;

      if (total + value.byteLength > maxBytes) {
        if (overflow === "reject") {
          throw new SafeFetchError(
            "BODY_TOO_LARGE",
            `Response body exceeds ${maxBytes} bytes`,
          );
        }
        const remaining = maxBytes - total;
        if (remaining > 0) chunks.push(value.slice(0, remaining));
        total = maxBytes;
        break;
      }

      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }

  if (chunks.length === 0) return new Uint8Array();
  if (chunks.length === 1) return chunks[0];
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

/**
 * SSRF-hardened fetch: scheme checks, DNS + private CIDR blocking, manual
 * redirect re-validation, sensitive-header stripping on cross-origin hops,
 * AbortSignal timeout, and streamed body size caps.
 */
export async function safeFetch(
  input: string,
  options: SafeFetchOptions = {},
): Promise<SafeFetchResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const overflow = options.overflow ?? "truncate";
  const fetchImpl = options.fetchImpl ?? fetch;

  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = options.signal
    ? AbortSignal.any([options.signal, timeoutSignal])
    : timeoutSignal;

  let current = input.trim();
  let headers = headersToRecord(options.headers);
  let method = (options.method ?? "GET").toUpperCase();
  let body = options.body ?? null;
  let previousUrl: URL | null = null;

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const { url, addresses } = await assertSafeUrl(current, options);

    if (previousUrl && !sameOrigin(previousUrl, url)) {
      headers = stripSensitiveHeaders(headers);
    }

    const init: RequestInit = {
      method,
      headers,
      body: method === "GET" || method === "HEAD" ? undefined : body,
      redirect: "manual",
      signal,
    };

    let response: Response;
    try {
      if (options.fetchImpl) {
        response = await fetchImpl(url.toString(), init);
      } else {
        const agent = createPinnedAgent(addresses);
        try {
          response = await fetch(url.toString(), {
            ...init,
            dispatcher: agent,
          } as RequestInit & UndiciRequestInit);
        } finally {
          await agent.close();
        }
      }
    } catch (cause) {
      if (cause instanceof SafeFetchError) throw cause;
      throw new SafeFetchError("FETCH_FAILED", `Request failed for ${url}`, {
        cause,
      });
    }

    if (isRedirectStatus(response.status)) {
      const location = response.headers.get("location");
      if (!location) {
        throw new SafeFetchError(
          "SSRF_BLOCKED",
          `Redirect without Location from ${url}`,
        );
      }
      if (hop === maxRedirects) {
        throw new SafeFetchError(
          "REDIRECT_LIMIT",
          `Exceeded max redirects (${maxRedirects})`,
        );
      }

      // Drain/cancel unused redirect body.
      void response.body?.cancel().catch(() => undefined);

      let nextUrl: URL;
      try {
        nextUrl = new URL(location, url);
      } catch (cause) {
        throw new SafeFetchError(
          "INVALID_URL",
          `Invalid redirect Location: ${location}`,
          { cause },
        );
      }

      // RFC 7231: 303 switches to GET; 301/302 historically treated as GET for unsafe methods.
      if (
        response.status === 303 ||
        ((response.status === 301 || response.status === 302) &&
          method !== "GET" &&
          method !== "HEAD")
      ) {
        method = "GET";
        body = null;
      }

      previousUrl = url;
      current = nextUrl.toString();
      continue;
    }

    const bodyBytes = await readResponseBodyLimited(response, maxBytes, overflow);
    return {
      response,
      finalUrl: url.toString(),
      body: bodyBytes,
    };
  }

  throw new SafeFetchError(
    "REDIRECT_LIMIT",
    `Exceeded max redirects (${maxRedirects})`,
  );
}

export const WEBHOOK_ALLOW_HOSTS = [
  "hooks.slack.com",
  "*.webhook.office.com",
  "*.logic.azure.com",
] as const;

export async function safeFetchText(
  input: string,
  options: SafeFetchOptions = {},
): Promise<{ text: string; finalUrl: string; status: number; ok: boolean }> {
  const result = await safeFetch(input, options);
  return {
    text: new TextDecoder("utf-8", { fatal: false }).decode(result.body),
    finalUrl: result.finalUrl,
    status: result.response.status,
    ok: result.response.ok,
  };
}

export async function safeFetchJson<T>(
  input: string,
  options: SafeFetchOptions = {},
): Promise<{ data: T | null; finalUrl: string; status: number; ok: boolean; raw: string }> {
  const result = await safeFetch(input, {
    ...options,
    overflow: options.overflow ?? "reject",
    maxBytes: options.maxBytes ?? 2_000_000,
  });
  const raw = new TextDecoder("utf-8", { fatal: false }).decode(result.body);
  if (!result.response.ok) {
    return {
      data: null,
      finalUrl: result.finalUrl,
      status: result.response.status,
      ok: false,
      raw,
    };
  }
  try {
    return {
      data: JSON.parse(raw) as T,
      finalUrl: result.finalUrl,
      status: result.response.status,
      ok: true,
      raw,
    };
  } catch {
    return {
      data: null,
      finalUrl: result.finalUrl,
      status: result.response.status,
      ok: true,
      raw,
    };
  }
}
