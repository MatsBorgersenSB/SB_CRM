import type {
  MarketFactOfferImplication,
  MarketPlaceId,
} from "@/lib/market-facts";

export type AuthoritativeMarketSource = {
  id: string;
  name: string;
  url: string;
  placeId: MarketPlaceId;
  subjects: string[];
  dealTerms?: string[];
  offerImplication: MarketFactOfferImplication;
  defaultOfferLine: string;
  defaultQualificationQuestion: string;
  /** Keywords that must appear in extracted text before creating an inbox card. */
  requiredKeywords: string[];
};

/**
 * Narrow, high-signal Nordic & EU authoritative policy/funding pages.
 * Every extracted update lands in the Market Fact Inbox (never auto-confirmed).
 */
export const AUTHORITATIVE_MARKET_SOURCES: AuthoritativeMarketSource[] = [
  {
    id: "ens-dk-biochar-aid",
    name: "Danish Energy Agency — Pyrolysis & Biochar Aid",
    url: "https://ens.dk/en/our-responsibilities/bioenergy/pyrolysis",
    placeId: "denmark",
    subjects: ["funding", "biochar", "pyrolysis", "aid", "subsidy"],
    offerImplication: "paid_feasibility",
    defaultOfferLine:
      "Check whether tender timelines, aid caps, or eligibility rules shifted for active Danish projects.",
    defaultQualificationQuestion:
      "Have the latest Danish Energy Agency scheme terms changed your project’s bid timeline or bankability?",
    requiredKeywords: ["pyrolysis", "pyrolyse", "biochar", "biokul"],
  },
  {
    id: "ec-crcf-removals",
    name: "European Commission — CRCF Carbon Removals",
    url: "https://climate.ec.europa.eu/eu-action/carbon-removals-and-carbon-farming_en",
    placeId: "europe",
    subjects: ["regulation", "biochar", "crcf", "certification"],
    offerImplication: "paid_feasibility",
    defaultOfferLine:
      "Verify whether CRCF certification schemes are recognized before modeling certificate revenue on EU deals.",
    defaultQualificationQuestion:
      "Does your revenue model rely on EU CRCF certification milestones or recognized schemes?",
    requiredKeywords: ["carbon removal", "crcf", "biochar", "certification"],
  },
  {
    id: "enova-no-climate",
    name: "Enova — Industrial Climate & Energy Support (Norway)",
    url: "https://www.enova.no/bedrift/",
    placeId: "norway",
    subjects: ["funding", "norway", "enova", "bioenergy", "biocarbon"],
    offerImplication: "paid_feasibility",
    defaultOfferLine:
      "Review current Enova support programmes before sizing capex co-funding on Norwegian pyrolysis or process-heat projects.",
    defaultQualificationQuestion:
      "Have you assessed Enova programme eligibility and application cut-offs for this site?",
    requiredKeywords: ["pyrolyse", "pyrolysis", "biokull", "biochar", "biokarbon", "spillvarme", "industri"],
  },
  {
    id: "vinnova-se-calls",
    name: "Vinnova — Swedish Innovation & Industrial Calls",
    url: "https://www.vinnova.se/en/calls-for-proposals/",
    placeId: "sweden",
    subjects: ["funding", "sweden", "biocarbon", "metallurgy", "pyrolysis"],
    offerImplication: "engineering",
    defaultOfferLine:
      "Check whether Swedish industrial or municipal partners can co-fund feasibility or piloting via current Vinnova calls.",
    defaultQualificationQuestion:
      "Is there an active Vinnova or Klimatklivet co-funding window aligned with your feasibility study?",
    requiredKeywords: ["pyrolysis", "biochar", "biocarbon", "biokol", "sludge", "metallurg", "circular"],
  },
];
