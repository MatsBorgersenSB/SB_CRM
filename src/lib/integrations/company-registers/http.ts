import type { UnifiedEuropeanCompany } from "@/lib/integrations/company-registers/types";
import { outboundUserAgent } from "@/lib/outbound-user-agent";
import { SafeFetchError, safeFetch } from "@/lib/security/safe-fetch";

const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_BODY_BYTES = 2_000_000;
const USER_AGENT = outboundUserAgent();

export async function fetchRegistryJson<T>(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<T | null> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, headers, method, body, ...rest } = init;
  void rest;

  try {
    const result = await safeFetch(url, {
      method: typeof method === "string" ? method : undefined,
      body: body ?? null,
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT,
        ...(headers as Record<string, string> | undefined),
      },
      timeoutMs,
      maxBytes: MAX_BODY_BYTES,
      overflow: "reject",
      maxRedirects: 3,
      requireHttps: true,
    });
    if (!result.response.ok) return null;
    const text = new TextDecoder("utf-8", { fatal: false }).decode(result.body);
    return JSON.parse(text) as T;
  } catch (error) {
    if (error instanceof SafeFetchError) return null;
    return null;
  }
}

export async function fetchRegistryText(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<string | null> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, headers, method, body, ...rest } = init;
  void rest;

  try {
    const result = await safeFetch(url, {
      method: typeof method === "string" ? method : undefined,
      body: body ?? null,
      headers: {
        Accept: "text/html,application/xhtml+xml",
        "User-Agent": USER_AGENT,
        ...(headers as Record<string, string> | undefined),
      },
      timeoutMs,
      maxBytes: MAX_BODY_BYTES,
      overflow: "reject",
      maxRedirects: 3,
      requireHttps: true,
    });
    if (!result.response.ok) return null;
    return new TextDecoder("utf-8", { fatal: false }).decode(result.body);
  } catch {
    return null;
  }
}

export function emptyCompany(
  partial: Partial<UnifiedEuropeanCompany> &
    Pick<UnifiedEuropeanCompany, "legalName" | "registrationNumber" | "country" | "countryCode" | "sourceRegistry">,
): UnifiedEuropeanCompany {
  return {
    continent: "Europe",
    ...partial,
  };
}

export function cleanText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim();
}

export function firstString(...values: unknown[]): string {
  for (const value of values) {
    const cleaned = cleanText(value);
    if (cleaned) return cleaned;
  }
  return "";
}

export function decodeHtml(value: string): string {
  return cleanText(
    value
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&middot;/g, "·")
      .replace(/&bull;/g, "·")
      .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code))),
  );
}
