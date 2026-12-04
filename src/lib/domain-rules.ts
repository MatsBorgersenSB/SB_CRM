const DEFAULT_INTERNAL_DOMAINS = [
  "standard.bio",
  "standardbio.com",
  "standardbio.no",
  "example.com",
] as const;

/**
 * Normalize a domain for comparison (lowercase, strip leading @ / trailing dots).
 */
export function normalizeDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/^@+/, "").replace(/\.+$/, "");
}

/**
 * Extract the domain portion of an email address.
 * Returns empty string when the address is malformed.
 */
export function extractEmailDomain(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf("@");
  if (at < 0 || at === trimmed.length - 1) return "";
  return normalizeDomain(trimmed.slice(at + 1));
}

/**
 * Enterprise internal mail domains from INTERNAL_DOMAINS (comma-separated).
 * Always includes Standard Bio defaults (standard.bio, standardbio.com, standardbio.no).
 */
export function getInternalDomains(): string[] {
  const raw = process.env.INTERNAL_DOMAINS?.trim();
  const parsed = raw
    ? raw
        .split(",")
        .map((part) => normalizeDomain(part))
        .filter(Boolean)
    : [];
  // Always keep Standard Bio defaults — env may omit standard.bio (docker-compose).
  return [...new Set([...DEFAULT_INTERNAL_DOMAINS, ...parsed])];
}

function domainMatchesInternal(emailDomain: string, internalDomain: string): boolean {
  if (!emailDomain || !internalDomain) return false;
  return (
    emailDomain === internalDomain || emailDomain.endsWith(`.${internalDomain}`)
  );
}

/**
 * True when the email's domain matches any configured internal domain
 * (exact or subdomain, e.g. mail.standardbio.com → standardbio.com).
 */
export function isInternalEmail(email: string): boolean {
  const domain = extractEmailDomain(email);
  if (!domain) return false;
  return getInternalDomains().some((internal) =>
    domainMatchesInternal(domain, internal),
  );
}

/** Logical negation of isInternalEmail. */
export function isExternalEmail(email: string): boolean {
  return !isInternalEmail(email);
}

const FREE_MAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "hotmail.no",
  "live.com",
  "live.no",
  "msn.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "yahoo.com",
  "yahoo.no",
  "proton.me",
  "protonmail.com",
  "aol.com",
  "gmx.com",
  "gmx.de",
  "web.de",
  "mail.com",
  "fastmail.com",
  "online.no",
]);

/**
 * True when a domain (or email address's domain) is a consumer/free-mail provider
 * that must never be used to infer or auto-create a Company.
 */
export function isFreeMailDomain(domainOrEmail: string): boolean {
  const domain = domainOrEmail.includes("@")
    ? extractEmailDomain(domainOrEmail)
    : normalizeDomain(domainOrEmail);
  return Boolean(domain && FREE_MAIL_DOMAINS.has(domain));
}
