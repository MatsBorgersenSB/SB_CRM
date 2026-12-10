const DEFAULT_CONTACT = "integrations@standard.bio";

/** Shared technical contact for outbound HTTP User-Agent strings (no personal PII). */
export function outboundContactEmail(): string {
  return process.env.OUTBOUND_CONTACT_EMAIL?.trim() || DEFAULT_CONTACT;
}

export function outboundUserAgent(
  product = "SmartCRM-StandardBio/1.0",
): string {
  return `${product} (${outboundContactEmail()})`;
}
