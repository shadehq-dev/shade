/*
 * Terms acceptance (decision 0002 point 21.11): which terms a person accepted, and the EU's 14-day right of withdrawal
 * with its exceptions (Directive 2011/83/EU, articles 9 and 16). Browser-safe.
 */

/** A text the business offers to accept, per language (`nl`, `en`), as a module's settings keep them. */
export interface OfferedTerms {
  language?: string
  text: string
}

/**
 * The text the person accepted, when it is one the business offers (in any of its languages), else null: a page may
 * only send back a text it was given, never one of its own.
 */
export function acceptedText(offered: readonly OfferedTerms[], given: string | null | undefined): string | null {
  const text = typeof given === 'string' ? given.trim() : ''
  return text ? offered.find(entry => entry.text.trim() === text)?.text ?? null : null
}

/**
 * What was sold, for the right of withdrawal:
 * - `goods`: 14 days from the day the customer received them;
 * - `services`: 14 days from the day the contract was made;
 * - `digital-content`: 14 days from the contract, lost once the supply starts with the customer's consent;
 * - `dated-leisure`: a leisure service on a set date (an event, a course on a date, accommodation): no right of
 *   withdrawal (article 16(l));
 * - `none`: no sale at a distance (a consent to how details are used, a booking without payment).
 */
export const WITHDRAWAL_KINDS = ['goods', 'services', 'digital-content', 'dated-leisure', 'none'] as const
export type WithdrawalKind = (typeof WITHDRAWAL_KINDS)[number]

/** The right of withdrawal of a kind of sale: how many days from when, or why there is none. */
export type WithdrawalRight
  = | { days: 14, from: 'receipt' | 'contract', lostWhenSupplyStarts?: true }
    | { exempt: 'dated-leisure' | 'not-a-distance-sale' }

export function withdrawalRight(kind: WithdrawalKind): WithdrawalRight {
  switch (kind) {
    case 'goods': return { days: 14, from: 'receipt' }
    case 'services': return { days: 14, from: 'contract' }
    case 'digital-content': return { days: 14, from: 'contract', lostWhenSupplyStarts: true }
    case 'dated-leisure': return { exempt: 'dated-leisure' }
    case 'none': return { exempt: 'not-a-distance-sale' }
  }
}

/**
 * The last day of the withdrawal period (`YYYY-MM-DD`): 14 days after the day it starts (`from`, a local date: the
 * day the goods arrived or the contract was made), so a contract made on 1 March can be withdrawn until 15 March. Null
 * when the kind has no right of withdrawal.
 */
export function withdrawalUntil(kind: WithdrawalKind, from: string): string | null {
  const right = withdrawalRight(kind)
  if ('exempt' in right) return null
  const [year, month, day] = from.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(year, month - 1, day + right.days)).toISOString().slice(0, 10)
}
