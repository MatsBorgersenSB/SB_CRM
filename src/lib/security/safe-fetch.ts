/**
 * SSRF-hardened fetch (DNS + private CIDR + redirect revalidation).
 * Sync URL helpers live in ./safe-url.ts so client bundles can validate without
 * pulling node:dns / undici (Vercel/Turbopack client chunk error).
 * Do not import this module from Client Components — use ./safe-url instead.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { Agent, type RequestInit as UndiciRequestInit } from "undici";
import {
  SafeUrlError,
  assertSafeUrlSync,
  detectIpFamily,
  hostMatchesAllowlist,
  isBlockedIp,
  isNonCanonicalIpHostname,
  isPublicHttpUrl,
  sanitizeHttpUrl,
  stripUrlHostnameBrackets,
  type SafeUrlOptions,
  type SafeUrlProtocol,
} from "./safe-url";

export {
  assertSafeUrlSync,
  hostMatchesAllowlist,
  isBlockedIp,
  isNonCanonicalIpHostname,
  isPublicHttpUrl,
  sanitizeHttpUrl,
};

/** @deprecated Prefer SafeUrlError — kept as alias for existing callers/tests. */
export const SafeFetchError = SafeUrlError;
export type SafeFetchError = SafeUrlError;

export type SafeFetchProtocol = SafeUrlProtocol;

export type SafeFetchOptions = SafeUrlOptions & {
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
  const host = stripUrlHostnameBrackets(url.hostname);

  const literalFamily = detectIpFamily(host);
  if (literalFamily === 4 || literalFamily === 6) {
    return { url, addresses: [{ address: host, family: literalFamily }] };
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
