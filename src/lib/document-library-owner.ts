/**
 * Suggest a company owner for a dropped file from names already in the registry.
 * Unknown stays unknown — never invent a company.
 */

export type DocumentLibraryOwnerCandidate = {
  CompanyID: string;
  Title: string;
};

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[_\-./\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function titleAppearsIn(haystack: string, title: string): boolean {
  const needle = normalize(title);
  if (needle.length < 3) return false;
  return haystack.includes(needle);
}

/** Longest unique company title found in the filename, or null when ambiguous. */
export function suggestCompanyFromFileName(
  fileName: string,
  companies: DocumentLibraryOwnerCandidate[],
): DocumentLibraryOwnerCandidate | null {
  const haystack = normalize(fileName);
  if (!haystack) return null;

  const matches = companies
    .filter((company) => titleAppearsIn(haystack, company.Title))
    .sort((a, b) => normalize(b.Title).length - normalize(a.Title).length);

  const best = matches[0];
  if (!best) return null;

  const bestLength = normalize(best.Title).length;
  const tied = matches.filter(
    (company) => normalize(company.Title).length === bestLength,
  );
  if (tied.length !== 1) return null;
  return best;
}

/** First unique company match across a dropped batch. */
export function suggestCompanyFromFiles(
  fileNames: string[],
  companies: DocumentLibraryOwnerCandidate[],
): DocumentLibraryOwnerCandidate | null {
  const found = new Map<string, DocumentLibraryOwnerCandidate>();
  for (const fileName of fileNames) {
    const match = suggestCompanyFromFileName(fileName, companies);
    if (match) found.set(match.CompanyID, match);
  }
  if (found.size !== 1) return null;
  return [...found.values()][0] ?? null;
}
