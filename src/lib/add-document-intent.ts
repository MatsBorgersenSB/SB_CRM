import type { CreateActivityInput } from "@/types/activity";
import type { Company } from "@/types/company";
import { companyRouteKey } from "@/types/company-360";

import {
  dispatchDocumentIntent,
  markDocumentIntent,
  type DocumentIntent,
} from "@/lib/create-document-intent";

/**
 * "Add document" is always one click away. Documents live on a record
 * (company, person, opportunity, project), so the action jumps to the
 * documents area of the record the user is looking at and opens Create/Import.
 */
export const ADD_DOCUMENT_EVENT = "smartcrm:add-document";
export const ADD_DOCUMENT_PENDING_KEY = "smartcrm:add-document-pending";

const PENDING_TTL_MS = 10_000;

/** Remember the click so a documents panel that mounts a moment later can open upload. */
export function markAddDocumentPending(): void {
  sessionStorage.setItem(ADD_DOCUMENT_PENDING_KEY, String(Date.now()));
  markDocumentIntent({ mode: "import" });
}

/** True once, and only if the click was recent — a stale flag must not hijack a later visit. */
export function consumeAddDocumentPending(): boolean {
  const raw = sessionStorage.getItem(ADD_DOCUMENT_PENDING_KEY);
  if (raw === null) return false;
  sessionStorage.removeItem(ADD_DOCUMENT_PENDING_KEY);
  const at = Number(raw);
  return Number.isFinite(at) && Date.now() - at < PENDING_TTL_MS;
}

/** Jump to the record documents area and open Create or Import. */
export function goAddDocument(
  pathname: string,
  intent: DocumentIntent,
  navigate: (url: string) => void,
): "needs-company" | "done" {
  markDocumentIntent(intent);
  const target = documentsUrlForPath(pathname) ?? "/documents";
  const [path = "", hash] = target.split("#");
  if (hash && path === window.location.pathname) {
    history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    window.location.hash = hash;
  } else {
    navigate(target);
  }
  dispatchDocumentIntent(intent);
  window.dispatchEvent(new Event(ADD_DOCUMENT_EVENT));
  return "done";
}

/** Documents URL for the record in `pathname`, the library, or null when unknown. */
export function documentsUrlForPath(pathname: string): string | null {
  if (pathname === "/documents" || pathname.startsWith("/documents?")) {
    return "/documents";
  }
  const match = /^\/(companies|contacts|opportunities|deals|projects)\/([^/?#]+)/.exec(
    pathname,
  );
  if (!match) return "/documents";
  const [, kind, id] = match;
  const base = `/${kind}/${id}`;
  if (kind === "opportunities" || kind === "deals" || kind === "projects") {
    return `${base}?view=work#documents`;
  }
  return `${base}#documents`;
}

/** Documents URL for a company picked in the "where does it belong?" dialog. */
export function documentsUrlForCompany(companyId: string): string {
  return `/companies/${encodeURIComponent(companyId)}#documents`;
}

/** Activity preset for the record in `pathname`, or empty when no record is open. */
export function activityPresetForPath(
  pathname: string,
  companies: Company[] = [],
): Partial<CreateActivityInput> {
  const match = /^\/(companies|contacts|opportunities|deals|projects)\/([^/?#]+)/.exec(
    pathname,
  );
  if (!match) return {};
  const [, kind, rawId] = match;
  if (!rawId) return {};
  const id = decodeURIComponent(rawId);

  if (kind === "companies") {
    const matched = companies.find(
      (company) => company.CompanyID === id || companyRouteKey(company) === id,
    );
    return { Company: { CompanyID: matched?.CompanyID ?? id } };
  }

  if (kind === "contacts") {
    const matched = companies.find((company) =>
      company.contacts.some((contact) => contact.ContactID === id),
    );
    return {
      Contact: { ContactID: id },
      ...(matched ? { Company: { CompanyID: matched.CompanyID } } : {}),
    };
  }

  if (kind === "opportunities" || kind === "deals") {
    const matched = companies.find((company) => company.pipelineIds.includes(id));
    return {
      Deal: { DealID: id },
      ...(matched ? { Company: { CompanyID: matched.CompanyID } } : {}),
    };
  }

  if (kind === "projects") {
    return { ProjectId: id };
  }

  return {};
}

