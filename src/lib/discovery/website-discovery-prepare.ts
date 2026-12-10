/**
 * Client-safe discovery prepare helpers.
 * Must not import website-fetch / safe-fetch (Turbopack client bundle).
 */
import { normalizeCompanyDomain } from "@/lib/company-domain";
import {
  enrichStructuredGeo,
  formatStructuredGeoLine,
  parseStructuredGeoAddress,
  type StructuredGeoAddress,
} from "@/lib/discovery/geo-address";
import type {
  DiscoveredCompany,
  WebsiteDiscoveryResult,
} from "@/lib/discovery/types";
import { normalizePhoneNumber } from "@/lib/m365/phone-normalization";

/** Reject Apache/directory listings and empty website titles. */
export function isUnusableCompanyTitle(name: string): boolean {
  const normalized = name.trim().toLowerCase();
  if (!normalized) return true;
  if (/^index of\b/.test(normalized)) return true;
  if (normalized === "/" || normalized === "home" || normalized === "untitled") return true;
  if (/^(welcome to|just a moment|access denied|403|404)\b/.test(normalized)) return true;
  return false;
}

/** ottem.no → Ottem */
export function companyNameFromDomain(domain: string): string {
  const host = normalizeCompanyDomain(domain);
  const base = (host.split(".")[0] ?? host).trim();
  if (!base) return "New Company";
  return base.charAt(0).toUpperCase() + base.slice(1);
}

/**
 * Prefer a real company name; if discovery returned a website title like "Index of /",
 * fall back to a capitalized domain label (e.g. Ottem).
 */
export function resolveDiscoveryCompanyName(name: string, domain: string): string {
  const trimmed = name.trim();
  if (trimmed && !isUnusableCompanyTitle(trimmed)) return trimmed;
  return companyNameFromDomain(domain || name);
}

function companyWithGeo(
  base: Omit<
    DiscoveredCompany,
    | "streetAddress"
    | "postalCode"
    | "city"
    | "stateRegion"
    | "country"
    | "countryCode"
    | "continent"
  >,
  geo: StructuredGeoAddress,
): DiscoveredCompany {
  const address = base.address.trim() || formatStructuredGeoLine(geo) || "";

  return {
    ...base,
    address,
    streetAddress: geo.streetAddress,
    postalCode: geo.postalCode,
    city: geo.city,
    stateRegion: geo.stateRegion,
    country: geo.country,
    countryCode: geo.countryCode,
    continent: geo.continent,
  };
}

/** Sanitize discovery payload before persistence (name, domain, phone, geo). Client-safe. */
export function prepareDiscoveryForImport(
  discovery: WebsiteDiscoveryResult,
): WebsiteDiscoveryResult {
  const domain =
    normalizeCompanyDomain(discovery.company.domain) ||
    normalizeCompanyDomain(discovery.company.website) ||
    normalizeCompanyDomain(discovery.sourceUrl);
  const name = resolveDiscoveryCompanyName(discovery.company.name, domain);
  const phone = normalizePhoneNumber(discovery.company.phone);

  const fromFields = enrichStructuredGeo(
    {
      streetAddress: discovery.company.streetAddress,
      postalCode: discovery.company.postalCode,
      city: discovery.company.city,
      stateRegion: discovery.company.stateRegion,
      country: discovery.company.country,
      countryCode: discovery.company.countryCode,
      continent: discovery.company.continent,
    },
    domain,
  );

  const fromAddress = parseStructuredGeoAddress(discovery.company.address, domain);
  const geo = enrichStructuredGeo(
    {
      streetAddress: fromFields.streetAddress || fromAddress.streetAddress,
      postalCode: fromFields.postalCode || fromAddress.postalCode,
      city: fromFields.city || fromAddress.city,
      stateRegion: fromFields.stateRegion || fromAddress.stateRegion,
      country: fromFields.country || fromAddress.country,
      countryCode: fromFields.countryCode || fromAddress.countryCode,
      continent: fromFields.continent || fromAddress.continent,
    },
    domain,
  );

  return {
    ...discovery,
    company: companyWithGeo(
      {
        name,
        phone,
        email: discovery.company.email,
        website: domain || discovery.company.website,
        address: discovery.company.address || formatStructuredGeoLine(geo),
        domain,
        registrationNumber: discovery.company.registrationNumber?.trim() || undefined,
        vatNumber: discovery.company.vatNumber?.trim() || undefined,
        industryCode: discovery.company.industryCode?.trim() || undefined,
        industryDescription: discovery.company.industryDescription?.trim() || undefined,
      },
      geo,
    ),
  };
}
