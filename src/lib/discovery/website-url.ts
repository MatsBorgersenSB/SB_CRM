/**
 * Client-safe website URL normalization (no fetch / no Node builtins).
 */

/** Normalize user website input to an absolute http(s) origin+path without trailing slash. */
export function normalizeWebsiteUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) throw new Error("Website URL is required.");

  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const url = new URL(withProtocol);
  url.hash = "";
  url.search = "";
  return url.toString().replace(/\/$/, "") || url.origin;
}

export function originFromUrl(url: string): string {
  return new URL(url).origin;
}
