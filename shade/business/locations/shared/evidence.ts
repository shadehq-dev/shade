import { isCountry, type Country } from './countries.ts'

/*
 * Where a customer of digital services is (decision 0002 points 21.3 and 21.6): the EU's rule for telecom, broadcasting
 * and electronic services (Implementing Regulation 282/2011, article 24b) lets the seller rely on two pieces of evidence
 * of different kinds that do not contradict each other, such as the billing address and the country of the IP address
 * (`countryOfIp`). Browser-safe. Experimental: its first plugin user is the first digital sale.
 */

/** The kinds of evidence the regulation names (article 24f). */
export const EVIDENCE_KINDS = ['billing-address', 'ip-address', 'bank', 'sim-card', 'landline', 'other'] as const
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number]

/** One piece of evidence: its kind and the country it points to, or null when it says nothing (an unknown IP address). */
export interface LocationEvidence {
  kind: EvidenceKind
  country: string | null
}

/** What the evidence settles: the customer's country, or null when it does not. */
export interface EvidenceVerdict {
  /** The country at least two kinds of evidence agree on, when exactly one country has that. */
  country: Country | null
  /** The kinds that point to that country. */
  agreeing: EvidenceKind[]
  /** A piece points elsewhere: worth a look, even when two others settle it. */
  contradicted: boolean
}

/**
 * The customer's country from the evidence: settled when two or more pieces of different kinds point to one country and
 * no other country has two kinds as well. Pieces that say nothing, or name no known country, count for nothing.
 */
export function customerCountry(evidence: readonly LocationEvidence[]): EvidenceVerdict {
  const kindsOf = new Map<Country, Set<EvidenceKind>>()
  for (const piece of evidence) {
    if (!piece.country || !isCountry(piece.country)) continue
    const kinds = kindsOf.get(piece.country) ?? kindsOf.set(piece.country, new Set()).get(piece.country)!
    kinds.add(piece.kind)
  }
  const settled = [...kindsOf].filter(([, kinds]) => kinds.size >= 2)
  const contradicted = kindsOf.size > 1
  if (settled.length !== 1) return { country: null, agreeing: [], contradicted }
  const [country, kinds] = settled[0]!
  return { country, agreeing: [...kinds].sort(), contradicted }
}
