/**
 * Browser-safe sync URL / IP policy checks (no Node builtins).
 * Used by client bundles via source-findings and by server-only safe-fetch.
 */

export type SafeUrlProtocol = "http:" | "https:";

export type SafeUrlOptions = {
  allowedProtocols?: SafeUrlProtocol[];
  requireHttps?: boolean;
  allowHosts?: string[];
};

export class SafeUrlError extends Error {
  readonly code:
    | "INVALID_URL"
    | "SSRF_BLOCKED"
    | "REDIRECT_LIMIT"
    | "BODY_TOO_LARGE"
    | "FETCH_FAILED";

  constructor(
    code: SafeUrlError["code"],
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "SafeUrlError";
    this.code = code;
  }
}

const IPV4_MAPPED = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i;
const IPV4_MAPPED_HEX = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i;

const IPV4_CIDRS: Array<{ base: number; prefix: number }> = [
  { base: ipv4ToInt([0, 0, 0, 0]), prefix: 8 },
  { base: ipv4ToInt([10, 0, 0, 0]), prefix: 8 },
  { base: ipv4ToInt([100, 64, 0, 0]), prefix: 10 },
  { base: ipv4ToInt([127, 0, 0, 0]), prefix: 8 },
  { base: ipv4ToInt([169, 254, 0, 0]), prefix: 16 },
  { base: ipv4ToInt([172, 16, 0, 0]), prefix: 12 },
  { base: ipv4ToInt([192, 0, 0, 0]), prefix: 24 },
  { base: ipv4ToInt([192, 0, 2, 0]), prefix: 24 },
  { base: ipv4ToInt([192, 168, 0, 0]), prefix: 16 },
  { base: ipv4ToInt([198, 18, 0, 0]), prefix: 15 },
  { base: ipv4ToInt([198, 51, 100, 0]), prefix: 24 },
  { base: ipv4ToInt([203, 0, 113, 0]), prefix: 24 },
  { base: ipv4ToInt([224, 0, 0, 0]), prefix: 4 },
  { base: ipv4ToInt([240, 0, 0, 0]), prefix: 4 },
];

function ipv4ToInt(parts: number[]): number {
  return (
    (((parts[0] & 255) << 24) >>> 0) +
    ((parts[1] & 255) << 16) +
    ((parts[2] & 255) << 8) +
    (parts[3] & 255)
  ) >>> 0;
}

function parseIpv4(ip: string): number[] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((part) => Number(part));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  // Reject leading-zero octal-ish forms except bare 0
  for (const part of parts) {
    if (part.length > 1 && part.startsWith("0")) return null;
  }
  return nums;
}

/** 0 = not an IP, 4 = IPv4, 6 = IPv6 (same contract as node:net isIP). */
export function detectIpFamily(host: string): 0 | 4 | 6 {
  const normalized = stripBrackets(host).trim().toLowerCase();
  if (parseIpv4(normalized)) return 4;
  if (normalized.includes(":")) {
    // Loose but practical IPv6 detection for literals used in URLs.
    if (/^[0-9a-f:]+$/i.test(normalized) || IPV4_MAPPED.test(normalized)) {
      return 6;
    }
  }
  return 0;
}

function isBlockedIpv4(ip: string): boolean {
  const parts = parseIpv4(ip);
  if (!parts) return true;
  const value = ipv4ToInt(parts);
  if (value === 0 || value === 0xffffffff) return true;
  for (const { base, prefix } of IPV4_CIDRS) {
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    if ((value & mask) === (base & mask)) return true;
  }
  return false;
}

function expandIpv6(ip: string): number[] | null {
  const normalized = ip.toLowerCase();
  if (normalized === "::") return Array(8).fill(0);
  const [head, tail] = normalized.split("::");
  const headParts = head ? head.split(":") : [];
  const tailParts = tail ? tail.split(":") : [];
  if (normalized.includes("::")) {
    if (headParts.length + tailParts.length > 7) return null;
    const missing = 8 - headParts.length - tailParts.length;
    const parts = [...headParts, ...Array(missing).fill("0"), ...tailParts];
    if (parts.length !== 8) return null;
    return parts.map((p) => Number.parseInt(p || "0", 16));
  }
  const parts = normalized.split(":");
  if (parts.length !== 8) return null;
  return parts.map((p) => Number.parseInt(p || "0", 16));
}

function isBlockedIpv6(ip: string): boolean {
  const parts = expandIpv6(ip);
  if (!parts || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 0xffff)) {
    return true;
  }
  // :: and ::1
  if (parts.every((n) => n === 0)) return true;
  if (
    parts[0] === 0 &&
    parts[1] === 0 &&
    parts[2] === 0 &&
    parts[3] === 0 &&
    parts[4] === 0 &&
    parts[5] === 0 &&
    parts[6] === 0 &&
    parts[7] === 1
  ) {
    return true;
  }
  // fc00::/7 ULA
  if ((parts[0] & 0xfe00) === 0xfc00) return true;
  // fe80::/10 link-local
  if ((parts[0] & 0xffc0) === 0xfe80) return true;
  // ff00::/8 multicast
  if ((parts[0] & 0xff00) === 0xff00) return true;
  // 2001:db8::/32 documentation
  if (parts[0] === 0x2001 && parts[1] === 0xdb8) return true;
  return false;
}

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
  const family = detectIpFamily(normalized);
  if (family === 4) return isBlockedIpv4(normalized);
  if (family === 6) {
    const dotted = IPV4_MAPPED.exec(normalized);
    if (dotted) return isBlockedIpv4(dotted[1]);

    const hexMapped = IPV4_MAPPED_HEX.exec(normalized);
    if (hexMapped) {
      const hi = Number.parseInt(hexMapped[1], 16);
      const lo = Number.parseInt(hexMapped[2], 16);
      const embedded = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
      return isBlockedIpv4(embedded);
    }

    return isBlockedIpv6(normalized);
  }
  return true;
}

/**
 * Reject non-canonical IP host encodings used to bypass dotted-quad checks
 * (decimal, hex, octal-ish dotted forms).
 */
export function isNonCanonicalIpHostname(hostname: string): boolean {
  const host = stripBrackets(hostname).trim().toLowerCase();
  if (!host || detectIpFamily(host)) return false;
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

function assertProtocol(url: URL, options: SafeUrlOptions): void {
  const allowed: SafeUrlProtocol[] = options.requireHttps
    ? ["https:"]
    : (options.allowedProtocols ?? ["http:", "https:"]);
  if (!allowed.includes(url.protocol as SafeUrlProtocol)) {
    throw new SafeUrlError("SSRF_BLOCKED", `Protocol not allowed: ${url.protocol}`);
  }
}

function assertHostPolicy(url: URL, options: SafeUrlOptions): void {
  const host = stripBrackets(url.hostname);
  if (!host) {
    throw new SafeUrlError("INVALID_URL", "URL hostname is required");
  }
  if (host.endsWith(".local") || host.endsWith(".internal") || host === "localhost") {
    throw new SafeUrlError("SSRF_BLOCKED", `Blocked hostname: ${host}`);
  }
  if (isNonCanonicalIpHostname(host)) {
    throw new SafeUrlError(
      "SSRF_BLOCKED",
      `Blocked non-canonical IP hostname: ${host}`,
    );
  }
  if (options.allowHosts && options.allowHosts.length > 0) {
    if (!hostMatchesAllowlist(host, options.allowHosts)) {
      throw new SafeUrlError("SSRF_BLOCKED", `Host not in allowlist: ${host}`);
    }
  }
  if (detectIpFamily(host) && isBlockedIp(host)) {
    throw new SafeUrlError("SSRF_BLOCKED", `Blocked address: ${host}`);
  }
}

/** Sync scheme/host/literal-IP checks (no DNS). Safe for client bundles. */
export function assertSafeUrlSync(rawUrl: string, options: SafeUrlOptions = {}): URL {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch (cause) {
    throw new SafeUrlError("INVALID_URL", `Invalid URL: ${rawUrl}`, { cause });
  }
  assertProtocol(url, options);
  assertHostPolicy(url, options);
  return url;
}

/**
 * Lightweight sync public-URL check for stored / parsed values.
 * Does not perform DNS — use server-only safeFetch before outbound GETs.
 */
export function isPublicHttpUrl(value: string, options: SafeUrlOptions = {}): boolean {
  try {
    assertSafeUrlSync(value, options);
    return true;
  } catch {
    return false;
  }
}

export function sanitizeHttpUrl(
  value: string | null | undefined,
  options: SafeUrlOptions = {},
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

export function stripUrlHostnameBrackets(hostname: string): string {
  return stripBrackets(hostname);
}
