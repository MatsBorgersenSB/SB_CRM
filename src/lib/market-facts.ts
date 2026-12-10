export type MarketPlaceId = "europe" | "nordics" | "denmark" | "sweden" | "norway";

export const MARKET_PLACE_OPTIONS: Array<{ id: MarketPlaceId; label: string }> = [
  { id: "europe", label: "Europe" },
  { id: "nordics", label: "Nordics" },
  { id: "denmark", label: "Denmark" },
  { id: "sweden", label: "Sweden" },
  { id: "norway", label: "Norway" },
];

export function isMarketPlaceId(value: string): value is MarketPlaceId {
  return MARKET_PLACE_OPTIONS.some((option) => option.id === value);
}

export function placeLabelForId(placeId: MarketPlaceId): string {
  return MARKET_PLACE_OPTIONS.find((option) => option.id === placeId)?.label ?? "Europe";
}

export type MarketFactDecision = "confirmed" | "dismissed";

export type MarketFactOriginKind =
  | "catalog"
  | "manual"
  | "finding"
  | "research_report"
  | "watcher"
  | "discovery";

export type MarketBudgetYear = {
  year: string;
  millionDkk: number;
};

export type MarketFactOfferImplication =
  | "paid_feasibility"
  | "engineering"
  | "machinery"
  | "watch";

export type MarketFact = {
  id: string;
  title: string;
  placeId: MarketPlaceId;
  placeLabel: string;
  /** Words used to match a question. */
  subjects: string[];
  /**
   * When set, a deal only inherits this card if feedstock or industry contains one of these words.
   * Funding and regulation cards leave this empty and follow place alone.
   */
  dealTerms?: string[];
  statement: string;
  offerLine: string;
  /** Single sharp question a rep can ask the customer or add to deal qualification. */
  qualificationQuestion?: string;
  /** Commercial motion implied by this market reality. */
  offerImplication?: MarketFactOfferImplication;
  /** Structured ISO deadline (YYYY-MM-DD) when this fact carries a commercial window. */
  deadlineDate?: string;
  /** Short human label for the timing window (e.g. "Tender Dec 2026 · Bids due Mar 2027"). */
  windowLabel?: string;
  asOf: string;
  source: string;
  sourceUrl?: string;
  originKind?: MarketFactOriginKind;
  originRefId?: string;
  /** True when stored in Postgres MarketFactRecord rather than static catalog. */
  isCustom?: boolean;
  budget?: MarketBudgetYear[];
  budgetNote?: string;
};

export type ResolvedMarketFact = MarketFact & {
  decision?: MarketFactDecision;
};

export const MARKET_FACT_READ_LABEL = "Read 6 October 2026";

export const MARKET_FACTS: MarketFact[] = [
  {
    id: "dk-soil-storage-aid",
    title: "Danish soil-storage aid",
    placeId: "denmark",
    placeLabel: "Denmark",
    subjects: ["funding", "biochar", "soil", "aid", "digestate", "subsidy"],
    statement:
      "DKK 10.2 billion (2025 prices) from 2027 to 2045 for biochar applied to Danish mineral agricultural soils. Tender tentatively December 2026, bids due March 2027. Operating aid only — not plant capex. Digestate from biogas is a named eligible chain.",
    offerLine:
      "A Danish project can underwrite carbon storage. It still needs a bankable plant, a feedstock contract, and a soil offtake.",
    qualificationQuestion:
      "Are you preparing a bid for the Danish biochar aid tender (bids due March 2027), and how are plant capex and mineral-soil offtake covered alongside operating aid?",
    offerImplication: "paid_feasibility",
    deadlineDate: "2027-03-31",
    windowLabel: "Tender Dec 2026 · Bids due Mar 2027",
    asOf: "2026-06-26",
    source: "Danish Energy Agency, market dialogue on the biochar aid scheme, 26 June 2026",
    budget: [
      { year: "2027", millionDkk: 184 },
      { year: "2028", millionDkk: 270 },
      { year: "2029", millionDkk: 398 },
      { year: "2030", millionDkk: 586 },
    ],
    budgetNote:
      "Million DKK per year, 2025 prices. From 2030 through 2045 the annual budget stays at 586 million DKK. Money cannot move between years, and it pays stored carbon, not construction.",
  },
  {
    id: "dk-bid-cap",
    title: "Danish bid cap and minimum volume",
    placeId: "denmark",
    placeLabel: "Denmark",
    subjects: ["funding", "biochar", "bid", "cap", "volume"],
    statement:
      "Expected cap DKK 1,750 per tonne of permanently stored CO2, equal to DKK 6,416 per tonne of carbon. Offers above the cap are rejected. Minimum commitment is 400 tonnes CO2 per year (109 tonnes of carbon).",
    offerLine:
      "Credit-style aid does not pay for the machine. Heat and a real offtake still have to carry the investment. A modular plant can clear the minimum volume.",
    qualificationQuestion:
      "Does your business case clear the 400 t CO2/year floor while staying below the DKK 1,750/t CO2 cap — and who buys the process heat?",
    offerImplication: "paid_feasibility",
    deadlineDate: "2027-03-31",
    windowLabel: "Expected cap DKK 1,750/t CO2 · Min 400 t/yr",
    asOf: "2026-06-26",
    source: "Danish Energy Agency, market dialogue on the biochar aid scheme, 26 June 2026",
  },
  {
    id: "eu-biochar-certification",
    title: "EU biochar certification",
    placeId: "europe",
    placeLabel: "Europe",
    subjects: ["regulation", "biochar", "crcf", "certification", "certificate"],
    statement:
      "The first CRCF methodology for biochar carbon removal entered into force on 7 May 2026. Eligible storage is soil, or incorporation into cement, concrete, or asphalt. Production and storage must be in the EU. First certificates are expected late 2026 or in 2027. Puro, Isometric and others applied for recognition in June–July 2026; assessment was still in progress.",
    offerLine:
      "Quote a certification path. Leave CRCF revenue out of a customer model until a scheme is recognised and a unit can be issued.",
    qualificationQuestion:
      "Does your financing model depend on EU CRCF carbon-removal revenue before scheme recognition and certificate issuance are live?",
    offerImplication: "paid_feasibility",
    windowLabel: "First CRCF certificates expected late 2026–2027",
    asOf: "2026-05-29",
    source:
      "European Parliament EPRS briefing on CRCF permanent removals, 2026. European Commission certification schemes page and CRCF Days note, 29 May 2026",
  },
  {
    id: "se-sewage-sludge",
    title: "Sewage-sludge pyrolysis",
    placeId: "sweden",
    placeLabel: "Sweden",
    subjects: ["feedstock", "sewage", "sludge", "pyrolysis", "municipal"],
    dealTerms: ["sludge", "sewage", "wastewater", "avlop", "avløp", "slam"],
    statement:
      "Roslagsvatten’s full-scale sludge pyrolysis plant at Margretelund is due to start in 2026 — the first in Sweden. Svenskt Vatten finds the market for the char still open: phosphorus plant-availability is unproven, and fertiliser or end-of-waste approval is required before it can be sold.",
    offerLine:
      "A municipal sludge lead is a real project. The sale waits until the char has a legal product status. Fertiliser value matters more than a soil-improver story.",
    qualificationQuestion:
      "What is your permitting path for end-of-waste or fertiliser approval of the sludge char, and how are you validating phosphorus plant-availability?",
    offerImplication: "paid_feasibility",
    windowLabel: "End-of-waste / fertiliser approval required",
    asOf: "2025-08-01",
    source:
      "Svenskt Vatten, Slambiokol — marknadspotential, kolkrediter och affärsmodell, 2025",
  },
  {
    id: "se-metallurgical-biocarbon",
    title: "Metallurgical biocarbon",
    placeId: "sweden",
    placeLabel: "Sweden",
    subjects: ["offtake", "metallurgy", "biocarbon", "phosphorus", "coal"],
    dealTerms: ["metal", "steel", "ferro", "metall", "silicon", "smelter"],
    statement:
      "Swerim’s HåBiMet feasibility study, finished June 2025, found biocarbon can replace fossil coal in metallurgy. Phosphorus in the char is the critical technical problem. EnviGas, LTU, Swerim, Stena and Outokumpu are in a Vinnova project through May 2027 aimed at a price that can meet metallurgical coal.",
    offerLine:
      "Industrial offtake is the Nordic demand that does not depend on a farm subsidy. Qualify fixed carbon and phosphorus before proposing a machinery package.",
    qualificationQuestion:
      "What fixed-carbon floor and maximum phosphorus specification does the smelter require, and what target price must biocarbon meet?",
    offerImplication: "engineering",
    deadlineDate: "2027-05-31",
    windowLabel: "Vinnova programme through May 2027",
    asOf: "2025-06-30",
    source:
      "Vinnova: HåBiMet technical feasibility (completed June 2025) and EnviGas two-stage pyrolysis (June 2024–May 2027)",
  },
  {
    id: "eu-few-furnaces",
    title: "Few delivered furnaces",
    placeId: "europe",
    placeLabel: "Europe",
    subjects: ["supply", "pyrolysis", "furnace", "capacity", "supplier"],
    statement:
      "Sweden Water Research’s Ellinge testbed reports few pyrolysis furnace suppliers, and few units delivered by each. European production cited by the Danish Energy Agency is still a field of smaller plants: more than 170 facilities and about 75,000 tonnes of biochar a year, after capacity rose about 50 percent from 2020 to 2023. On those prices, pyrolysis was not profitable without support.",
    offerLine:
      "References, commissioning, and a heat user are the competitive ground. A capacity headline is not a purchase order.",
    qualificationQuestion:
      "Who is the anchor heat user on site, and what commissioning reference evidence does the buyer’s investment committee require?",
    offerImplication: "engineering",
    asOf: "2026-06-26",
    source:
      "Sweden Water Research, Testbed Ellinge. Danish Energy Agency pyrolysis strategy, citing European production through 2023",
  },
];

const PLACE_RANK: Record<MarketPlaceId, number> = {
  europe: 0,
  nordics: 1,
  denmark: 2,
  sweden: 2,
  norway: 2,
};

const COUNTRY_PLACES: Record<string, MarketPlaceId[]> = {
  denmark: ["europe", "nordics", "denmark"],
  danmark: ["europe", "nordics", "denmark"],
  dk: ["europe", "nordics", "denmark"],
  sweden: ["europe", "nordics", "sweden"],
  sverige: ["europe", "nordics", "sweden"],
  se: ["europe", "nordics", "sweden"],
  norway: ["europe", "nordics", "norway"],
  norge: ["europe", "nordics", "norway"],
  no: ["europe", "nordics", "norway"],
  finland: ["europe", "nordics"],
  suomi: ["europe", "nordics"],
  fi: ["europe", "nordics"],
  iceland: ["europe", "nordics"],
  ísland: ["europe", "nordics"],
  is: ["europe", "nordics"],
  nordics: ["europe", "nordics"],
  nordic: ["europe", "nordics"],
  europe: ["europe"],
  eu: ["europe"],
  germany: ["europe"],
  deutschland: ["europe"],
  de: ["europe"],
  netherlands: ["europe"],
  "the netherlands": ["europe"],
  nederland: ["europe"],
  holland: ["europe"],
  nl: ["europe"],
  france: ["europe"],
  fr: ["europe"],
  belgium: ["europe"],
  belgië: ["europe"],
  belgique: ["europe"],
  be: ["europe"],
  austria: ["europe"],
  österreich: ["europe"],
  at: ["europe"],
  poland: ["europe"],
  polska: ["europe"],
  pl: ["europe"],
  spain: ["europe"],
  españa: ["europe"],
  es: ["europe"],
  italy: ["europe"],
  italia: ["europe"],
  it: ["europe"],
  portugal: ["europe"],
  pt: ["europe"],
  ireland: ["europe"],
  ie: ["europe"],
  switzerland: ["europe"],
  schweiz: ["europe"],
  suisse: ["europe"],
  ch: ["europe"],
  "united kingdom": ["europe"],
  uk: ["europe"],
  gb: ["europe"],
  "great britain": ["europe"],
  estonia: ["europe"],
  ee: ["europe"],
  latvia: ["europe"],
  lv: ["europe"],
  lithuania: ["europe"],
  lt: ["europe"],
  czechia: ["europe"],
  "czech republic": ["europe"],
  cz: ["europe"],
  slovakia: ["europe"],
  sk: ["europe"],
  hungary: ["europe"],
  hu: ["europe"],
  romania: ["europe"],
  ro: ["europe"],
  bulgaria: ["europe"],
  bg: ["europe"],
  croatia: ["europe"],
  hr: ["europe"],
  slovenia: ["europe"],
  si: ["europe"],
  greece: ["europe"],
  gr: ["europe"],
  luxembourg: ["europe"],
  lu: ["europe"],
  cyprus: ["europe"],
  malta: ["europe"],
};

const QUERY_PLACE: Array<{ words: string[]; places: MarketPlaceId[] }> = [
  { words: ["denmark", "danish", "danmark"], places: ["denmark"] },
  { words: ["sweden", "swedish", "sverige"], places: ["sweden"] },
  { words: ["norway", "norwegian", "norge"], places: ["norway"] },
  { words: ["nordic", "nordics"], places: ["nordics", "denmark", "sweden", "norway"] },
  {
    words: ["europe", "european"],
    places: ["europe", "nordics", "denmark", "sweden", "norway"],
  },
];

const STOP = new Set([
  "a",
  "an",
  "the",
  "of",
  "on",
  "in",
  "and",
  "or",
  "for",
  "to",
  "from",
  "with",
  "related",
  "about",
  "market",
  "facts",
  "fact",
  "what",
  "is",
  "are",
  "how",
  "treatment",
  "treating",
  "using",
  "use",
]);

export function resolveMarketFacts(
  decisions: Record<string, MarketFactDecision | undefined>,
): ResolvedMarketFact[] {
  return MARKET_FACTS.map((fact) => {
    const decision = decisions[fact.id];
    return decision ? { ...fact, decision } : { ...fact };
  });
}

export function placesForCountry(
  country: string | null | undefined,
  continent?: string | null | undefined,
): MarketPlaceId[] {
  const key = (country ?? "").trim().toLowerCase();
  if (key && COUNTRY_PLACES[key]) return COUNTRY_PLACES[key];
  const continentKey = (continent ?? "").trim().toLowerCase();
  if (continentKey === "europe" || continentKey === "eu") return ["europe"];
  if (!key) return ["europe"];
  return [];
}

export function factMatchesTarget(
  fact: MarketFact,
  input: {
    country?: string | null;
    continent?: string | null;
    feedstock?: string | null;
    industry?: string | null;
    text?: string | null;
  },
): boolean {
  const places = new Set(placesForCountry(input.country, input.continent));
  if (places.size === 0) return false;
  if (!places.has(fact.placeId)) return false;
  if (!fact.dealTerms?.length) return true;
  const hay = `${input.feedstock ?? ""} ${input.industry ?? ""} ${input.text ?? ""}`.toLowerCase();
  return fact.dealTerms.some((term) => hay.includes(term));
}

export function marketFactsForDeal(
  facts: ResolvedMarketFact[],
  input: {
    country?: string | null;
    continent?: string | null;
    feedstock?: string | null;
    industry?: string | null;
    text?: string | null;
  },
): ResolvedMarketFact[] {
  return facts
    .filter((fact) => fact.decision === "confirmed" && factMatchesTarget(fact, input))
    .sort((a, b) => PLACE_RANK[b.placeId] - PLACE_RANK[a.placeId]);
}

export type MarketFactAffectedDeal = {
  id: string;
  name: string;
  companyName: string;
  stage?: string;
  href: string;
};

export type MarketFactPortfolioImpact = {
  factId: string;
  deals: MarketFactAffectedDeal[];
  sellToCompanyCount: number;
  sellToCompanyNames: string[];
};

export type MarketFactDealLike = {
  id: string;
  assetName: string;
  companyId?: string | null;
  companyName?: string | null;
  stage?: string | null;
  feedstock?: string | null;
  industry?: string | null;
  description?: string | null;
  isClosed?: boolean;
};

export type MarketFactCompanyLike = {
  id: string;
  name: string;
  country?: string | null;
  continent?: string | null;
  industry?: string | null;
  sectors?: string[] | null;
  isSellTo?: boolean;
};

export function computeMarketFactImpact(
  fact: MarketFact,
  deals: MarketFactDealLike[],
  companies: MarketFactCompanyLike[],
  dealHref: (dealId: string) => string = (id) => `/opportunities/${encodeURIComponent(id)}`,
): MarketFactPortfolioImpact {
  const companyById = new Map<string, MarketFactCompanyLike>();
  const companyByName = new Map<string, MarketFactCompanyLike>();
  for (const company of companies) {
    if (company.id) companyById.set(company.id.toLowerCase(), company);
    if (company.name) companyByName.set(company.name.trim().toLowerCase(), company);
  }

  const matchedDeals: MarketFactAffectedDeal[] = [];
  for (const deal of deals) {
    if (deal.isClosed) continue;
    const company =
      (deal.companyId ? companyById.get(deal.companyId.toLowerCase()) : undefined) ??
      (deal.companyName ? companyByName.get(deal.companyName.trim().toLowerCase()) : undefined);
    const matches = factMatchesTarget(fact, {
      country: company?.country,
      continent: company?.continent,
      feedstock: deal.feedstock,
      industry: deal.industry ?? company?.industry,
      text: `${deal.assetName} ${deal.description ?? ""} ${(company?.sectors ?? []).join(" ")}`,
    });
    if (matches) {
      matchedDeals.push({
        id: deal.id,
        name: deal.assetName,
        companyName: company?.name ?? deal.companyName ?? "Unknown company",
        stage: deal.stage ?? undefined,
        href: dealHref(deal.id),
      });
    }
  }

  const matchedSellTo = companies.filter(
    (company) =>
      company.isSellTo &&
      factMatchesTarget(fact, {
        country: company.country,
        continent: company.continent,
        industry: company.industry,
        text: `${company.name} ${(company.sectors ?? []).join(" ")}`,
      }),
  );

  return {
    factId: fact.id,
    deals: matchedDeals,
    sellToCompanyCount: matchedSellTo.length,
    sellToCompanyNames: matchedSellTo.slice(0, 5).map((company) => company.name),
  };
}

export function daysUntilMarketFactDeadline(
  fact: MarketFact,
  now: Date = new Date(),
): number | null {
  if (!fact.deadlineDate) return null;
  const parsed = Date.parse(`${fact.deadlineDate}T23:59:59Z`);
  if (Number.isNaN(parsed)) return null;
  return Math.ceil((parsed - now.getTime()) / (24 * 60 * 60 * 1000));
}

export function isMarketFactWindowActive(
  fact: MarketFact,
  now: Date = new Date(),
  horizonDays = 180,
): boolean {
  const days = daysUntilMarketFactDeadline(fact, now);
  return days !== null && days >= 0 && days <= horizonDays;
}

/**
 * Returns a plain-language freshness warning if a fact's deadline has passed
 * or its `asOf` date is older than `maxAgeDays` (default 180 days).
 */
export function marketFactStaleReason(
  fact: MarketFact,
  now: Date = new Date(),
  maxAgeDays = 180,
): string | null {
  const deadlineDays = daysUntilMarketFactDeadline(fact, now);
  if (deadlineDays !== null && deadlineDays < 0) {
    return `Window closed ${fact.deadlineDate} — re-verify status`;
  }
  const asOfMs = Date.parse(`${fact.asOf}T00:00:00Z`);
  if (!Number.isNaN(asOfMs)) {
    const ageDays = Math.floor((now.getTime() - asOfMs) / (24 * 60 * 60 * 1000));
    if (ageDays > maxAgeDays) {
      return `Last verified ${fact.asOf} (${ageDays}d ago) — needs refresh`;
    }
  }
  return null;
}

export function isMarketFactStale(
  fact: MarketFact,
  now: Date = new Date(),
  maxAgeDays = 180,
): boolean {
  return marketFactStaleReason(fact, now, maxAgeDays) !== null;
}

export type MarketFactSearch = {
  confirmed: ResolvedMarketFact[];
  /** Matched the question but nobody has confirmed them yet. */
  pending: ResolvedMarketFact[];
};

export function searchMarketFacts(
  query: string,
  facts: ResolvedMarketFact[],
): MarketFactSearch {
  const raw = query.toLowerCase().replace(/[^a-z0-9æøå\s-]/g, " ");
  const namedPlaces = new Set<MarketPlaceId>();
  for (const entry of QUERY_PLACE) {
    if (entry.words.some((word) => raw.includes(word))) {
      for (const place of entry.places) namedPlaces.add(place);
    }
  }
  const tokens = raw
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 2 && !STOP.has(token))
    .filter(
      (token) => !QUERY_PLACE.some((entry) => entry.words.includes(token)),
    );

  const hits = (fact: ResolvedMarketFact) => {
    if (namedPlaces.size > 0 && !namedPlaces.has(fact.placeId)) return false;
    if (tokens.length === 0) return namedPlaces.size > 0;
    const hay = `${fact.title} ${fact.statement} ${fact.offerLine} ${fact.subjects.join(" ")} ${fact.placeLabel}`.toLowerCase();
    return tokens.every((token) => hay.includes(token));
  };

  const matched = facts.filter(hits);
  return {
    confirmed: matched
      .filter((fact) => fact.decision === "confirmed")
      .sort((a, b) => PLACE_RANK[a.placeId] - PLACE_RANK[b.placeId]),
    pending: matched.filter((fact) => !fact.decision),
  };
}
