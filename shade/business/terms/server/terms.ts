import { createHash } from 'node:crypto'
import { inArray, lt } from 'drizzle-orm'
import { pluginOfContext, type ServiceContext } from '../../../kernel/context.ts'
import { validation } from '../../../kernel/errors.ts'
import { normalizeUuid, toIso } from '../../../kernel/service-helpers.ts'
import { registerPersonalData } from '../../../features/privacy/server/index.ts'
import { registerRetention } from '../../../features/retention/server/index.ts'
import { WITHDRAWAL_KINDS, type WithdrawalKind } from '../shared/terms.ts'
import { termsAcceptances } from './terms.sql.ts'

/*
 * Terms acceptance (decision 0055 point 7.11): a plugin records that a person accepted one of its texts, in the
 * transaction of what it was accepted for. The proof is kept as written: the text, its version, the contact, the
 * subject and the kind of sale for the right of withdrawal. Core's privacy counts it as kept (it proves a contract or
 * a consent), and retention deletes it after its period (seven years by default, the bookkeeping term).
 */

/** A text's version: the first 16 hex of its SHA-256, the same for the same text wherever it was offered. */
export const termsVersion = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16)

const NAME = /^[a-z][a-z0-9-]{0,39}$/

export interface AcceptTermsInput {
  /** Which of the plugin's terms (`checkout`, `booking`): small letters, digits and hyphens. */
  terms: string
  /** The text as the person accepted it (one the plugin offers: check it with `acceptedText`). */
  text: string
  /** The person, by their contact (decision 0053 point 6). */
  contactId: string
  /** What it was accepted for: `{ type: 'order', id }`. */
  subject: { type: string, id: string }
  /** The kind of sale, for the right of withdrawal. */
  withdrawal: WithdrawalKind
  at?: Date
}

export interface TermsAcceptance {
  id: string
  version: string
  acceptedAt: string
}

/**
 * Records that the contact accepted `text`, in the caller's transaction when there is one. Only for the context SHADE
 * made for a plugin: the acceptance is that plugin's. VALIDATION for a malformed name, text, contact or kind of sale.
 */
export async function acceptTerms(ctx: ServiceContext, input: AcceptTermsInput): Promise<TermsAcceptance> {
  const owner = pluginOfContext(ctx)
  if (!owner) throw new Error('acceptTerms needs the context SHADE gave the plugin’s code: not one made up')
  const invalid = (path: string, message: string, key: string) => validation(undefined, [{ path, message, key }])
  if (typeof input.terms !== 'string' || !NAME.test(input.terms)) throw invalid('terms', 'The terms are named with small letters, digits and hyphens', 'terms.errors.name')
  const text = typeof input.text === 'string' ? input.text.trim() : ''
  if (!text || text.length > 2000) throw invalid('text', 'The accepted text is 1 to 2000 characters', 'terms.errors.text')
  const contactId = normalizeUuid(input.contactId)
  if (!contactId) throw invalid('contactId', 'Not a contact', 'terms.errors.contact')
  if (!(WITHDRAWAL_KINDS as readonly string[]).includes(input.withdrawal)) throw invalid('withdrawal', 'Not a kind of sale', 'terms.errors.withdrawal')
  if (!input.subject || !NAME.test(input.subject.type) || typeof input.subject.id !== 'string' || !input.subject.id || input.subject.id.length > 200) {
    throw invalid('subject', 'What the terms were accepted for: a type and an id', 'terms.errors.subject')
  }
  const at = input.at ?? new Date()
  const version = termsVersion(text)
  const [row] = await ctx.db.insert(termsAcceptances).values({
    owner, terms: input.terms, version, text, contactId, subjectType: input.subject.type, subjectId: input.subject.id, withdrawal: input.withdrawal, acceptedAt: at
  }).returning({ id: termsAcceptances.id })
  return { id: row!.id, version, acceptedAt: toIso(at) }
}

/** Seven years by default: the term the bookkeeping the sale belongs to is kept. */
const TERMS_DAYS = 7 * 365 + 2

registerRetention({
  key: 'terms-acceptances',
  label: 'retention.kinds.termsAcceptances',
  help: 'retention.kinds.termsAcceptancesHelp',
  defaultDays: TERMS_DAYS,
  minDays: 2 * 365,
  purge: async (db, before) => (await db.delete(termsAcceptances).where(lt(termsAcceptances.acceptedAt, before)).returning({ id: termsAcceptances.id })).length
})

// A person's acceptances prove a contract or a consent: in their data, kept on erasure, gone with retention's period.
registerPersonalData({
  key: 'terms-acceptances',
  label: 'privacy.kinds.termsAcceptances',
  keepReason: 'privacy.kinds.termsAcceptancesKept',
  find: async (ctx, _email, _accountIds, contactIds) => contactIds.length
    ? (await ctx.db.select({ terms: termsAcceptances.terms, version: termsAcceptances.version, text: termsAcceptances.text, for: termsAcceptances.subjectType, acceptedAt: termsAcceptances.acceptedAt, by: termsAcceptances.owner })
        .from(termsAcceptances).where(inArray(termsAcceptances.contactId, [...contactIds])).orderBy(termsAcceptances.acceptedAt))
        .map(row => ({ ...row, acceptedAt: toIso(row.acceptedAt) }))
    : []
})
