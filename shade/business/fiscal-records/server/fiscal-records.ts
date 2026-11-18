import { createHash } from 'node:crypto'
import { and, eq, inArray, lte } from 'drizzle-orm'
import { pluginOfContext, type ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { notFound, validation } from '../../../kernel/errors.ts'
import { isFeatureOn } from '../../../kernel/features.ts'
import { normalizeUuid, toIso } from '../../../kernel/service-helpers.ts'
import { zonedInstant } from '../../../kernel/time.ts'
import { registerPersonalData } from '../../../features/privacy/server/index.ts'
import { registerRetention } from '../../../features/retention/server/index.ts'
import { readSiteSettings } from '../../../features/settings/server/index.ts'
import { nextNumber, type TakenNumber } from '../../numbering/server/index.ts'
import { fiscalRecords } from './fiscal-records.sql.ts'

/*
 * Fiscal records (decision 0055 point 7.9, decision 0018 point 3): a plugin issues a document the law keeps (an
 * invoice, a credit invoice, a receipt) in the change's transaction: its number from the plugin's series, its document
 * made with that number, and the date it is kept until. The record is written once and never changed. Core's privacy
 * counts it as kept, with that date, when its person is erased; retention deletes it once the date has passed. It
 * follows the `files` switch (point 5): while private files are off, nothing new is issued.
 */

/** Seven years in the Netherlands, counted from the end of the year it was issued. */
export const FISCAL_RETENTION_YEARS = 7
/** A document is at most 25 MB, as a private file. */
const MAX_BYTES = 25 * 1024 * 1024
const KIND = /^[a-z][a-z0-9-]{0,39}$/
const CONTENT_TYPE = /^[a-z]+\/[a-z0-9.+-]+$/

export interface IssueFiscalRecordInput {
  /** The plugin's numbering series (`invoices`); the number is the next of this year's. */
  series: string
  /** What it is (`invoice`, `credit`): small letters, digits and hyphens. */
  kind: string
  /** The moment it is issued (default now): its year picks the series' year and the end date. */
  at?: Date
  /** How many digits the number's sequence has (default 4: `2026-0001`). */
  digits?: number
  /** The contact it was issued to, when a person (decision 0053 point 6). */
  contactId?: string | null
  /** The document's content type, such as `application/pdf`. */
  contentType: string
  /** Makes the document, which names its number. */
  render: (taken: TakenNumber) => Uint8Array | Promise<Uint8Array>
}

/** A fiscal record just issued: its id, number, dates and document. */
export interface IssuedFiscalRecord {
  id: string
  number: string
  issuedAt: string
  keptUntil: string
  body: Uint8Array
}

/** A plugin's own fiscal record with its document. */
export interface FiscalRecordFile {
  id: string
  kind: string
  number: string
  issuedAt: string
  keptUntil: string
  contentType: string
  body: Uint8Array
}

/** 00:00 on 1 January of the eighth year after `year`, in the site's time zone: the end of seven whole years. */
const keptUntilOf = (year: number, timeZone: string): Date => zonedInstant(`${year + FISCAL_RETENTION_YEARS + 1}-01-01`, '00:00', timeZone)

/**
 * Issues a fiscal record in the caller's transaction (`inTransaction`, or `withDb` on one): takes the next number of
 * the plugin's series, makes the document with it, and keeps both, with the date the law keeps them until. A rollback
 * leaves no record and gives the number back. Only for the context SHADE made for a plugin: the record and the series
 * are that plugin's. NOT_FOUND while private files are switched off. VALIDATION for a malformed kind, content type or
 * document.
 */
export async function issueFiscalRecord(ctx: ServiceContext, input: IssueFiscalRecordInput): Promise<IssuedFiscalRecord> {
  const owner = pluginOfContext(ctx)
  if (!owner) throw new Error('issueFiscalRecord needs the context SHADE gave the plugin’s code: not one made up')
  if (!isFeatureOn('files')) throw notFound({ key: 'fiscalRecords.errors.filesOff' }, 'Private files are switched off, and fiscal records with them')
  if (typeof input.kind !== 'string' || !KIND.test(input.kind)) throw validation({ key: 'fiscalRecords.errors.kind' }, 'A fiscal record’s kind is small letters, digits and hyphens')
  if (typeof input.contentType !== 'string' || !CONTENT_TYPE.test(input.contentType)) throw validation({ key: 'files.errors.contentType' }, 'A file needs its content type, such as application/pdf')
  const contactId = input.contactId ? normalizeUuid(input.contactId) : null
  if (input.contactId && !contactId) throw validation({ key: 'fiscalRecords.errors.contact' }, 'Not a contact')
  const at = input.at ?? new Date()
  const taken = await nextNumber(ctx, input.series, { at, digits: input.digits })
  const body = await input.render(taken)
  if (!(body instanceof Uint8Array)) throw validation({ key: 'files.errors.notBytes' }, 'A file is bytes (a Uint8Array)')
  if (body.byteLength > MAX_BYTES) throw validation({ key: 'files.errors.tooLarge' }, 'A file is at most 25 MB')
  const { timeZone } = await readSiteSettings(ctx.db)
  const keptUntil = keptUntilOf(taken.year, timeZone)
  const [row] = await ctx.db.insert(fiscalRecords).values({
    owner,
    series: input.series,
    kind: input.kind,
    number: taken.number,
    issuedAt: at,
    keptUntil,
    contactId,
    contentType: input.contentType,
    size: body.byteLength,
    sha256: createHash('sha256').update(body).digest('hex'),
    body
  }).returning({ id: fiscalRecords.id })
  return { id: row!.id, number: taken.number, issuedAt: toIso(at), keptUntil: toIso(keptUntil), body }
}

/** One of the plugin's own fiscal records with its document, or null when there is none (or it is another's). */
export async function fiscalRecordFile(ctx: ServiceContext, id: string): Promise<FiscalRecordFile | null> {
  const owner = pluginOfContext(ctx)
  if (!owner) throw new Error('fiscalRecordFile needs the context SHADE gave the plugin’s code: not one made up')
  const key = normalizeUuid(id)
  if (!key) return null
  const [row] = await ctx.db.select().from(fiscalRecords).where(and(eq(fiscalRecords.id, key), eq(fiscalRecords.owner, owner)))
  return row
    ? { id: row.id, kind: row.kind, number: row.number, issuedAt: toIso(row.issuedAt), keptUntil: toIso(row.keptUntil), contentType: row.contentType, body: row.body }
    : null
}

/** Deletes the records whose end date has passed; how many went. */
export async function purgeFiscalRecords(db: DbOrTx, now: Date): Promise<number> {
  return (await db.delete(fiscalRecords).where(lte(fiscalRecords.keptUntil, now)).returning({ id: fiscalRecords.id })).length
}

// The law sets the period, per record: retention deletes a record once its end date has passed (decision 0018 point 3).
registerRetention({
  key: 'fiscal-records',
  label: 'retention.kinds.fiscalRecords',
  help: 'retention.kinds.fiscalRecordsHelp',
  defaultDays: (FISCAL_RETENTION_YEARS + 1) * 366,
  minDays: (FISCAL_RETENTION_YEARS + 1) * 366,
  fixed: true,
  purge: (db, _before, now) => purgeFiscalRecords(db, now)
})

// A person's fiscal records are kept by law until their end date (decision 0018 point 3): an erasure counts them as
// kept, with that date, and deletes only those whose date has passed.
registerPersonalData({
  key: 'fiscal-records',
  label: 'privacy.kinds.fiscalRecords',
  keepReason: 'privacy.kinds.fiscalRecordsKept',
  find: async (ctx, _email, _accountIds, contactIds) => contactIds.length
    ? (await ctx.db.select({ kind: fiscalRecords.kind, number: fiscalRecords.number, issuedAt: fiscalRecords.issuedAt, keptUntil: fiscalRecords.keptUntil, issuedBy: fiscalRecords.owner })
        .from(fiscalRecords).where(inArray(fiscalRecords.contactId, [...contactIds])).orderBy(fiscalRecords.issuedAt))
        .map(row => ({ ...row, issuedAt: toIso(row.issuedAt), keptUntil: toIso(row.keptUntil) }))
    : [],
  erase: async (ctx, _email, _accountIds, contactIds) => contactIds.length
    ? (await ctx.db.delete(fiscalRecords).where(and(inArray(fiscalRecords.contactId, [...contactIds]), lte(fiscalRecords.keptUntil, new Date()))).returning({ id: fiscalRecords.id })).length
    : 0
})
