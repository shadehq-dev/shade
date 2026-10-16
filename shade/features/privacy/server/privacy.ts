import { eq, ilike, sql } from 'drizzle-orm'
import type { ServiceContext } from '../../../platform/context'
import { tables } from '../../../platform/db'
import { parseInput, unauthorized } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { likePattern, toIso } from '../../../platform/service-helpers'
import { recordAudit } from '../../audit/server/audit'
import { PersonQuery, type ErasedPersonalData, type PersonalData } from '../shared/privacy'

/*
 * Personal data per person (decision 0019, known issue 2.7). Core and plugins register sources: each finds what it
 * keeps about an email address, and erases it, or says why the law makes it keep it. Plugin sources apply also
 * while the plugin is switched off: switching off keeps the data.
 */

export interface PersonalDataSource {
  /** Unique key; plugin sources are prefixed with the plugin name (`appointments.appointments`). */
  key: string
  /** Admin translation key of the kind's name. */
  label: string
  /** The person's records, as plain data for the export. `email` is lowercase. */
  find: (ctx: ServiceContext, email: string) => Promise<unknown[]>
  /** Deletes the person's records; returns how many. Absent when they must be kept (`keepReason`). */
  erase?: (ctx: ServiceContext, email: string) => Promise<number>
  /** Admin translation key: why the records are kept (e.g. bookkeeping law). */
  keepReason?: string
}

const sources = new Map<string, PersonalDataSource>()

/** Adds a source. Registering a key again replaces it (the plugin loader may run more than once, e.g. in tests). */
export function registerPersonalData(source: PersonalDataSource): void {
  if (!source.erase && !source.keepReason) throw new Error(`Personal data "${source.key}" needs erase or a keepReason`)
  sources.set(source.key, source)
}

export function personalDataSources(): PersonalDataSource[] {
  return [...sources.values()]
}

/**
 * Everything kept about one email address, per kind, for the admin to read or download. Permission
 * `settings.update` (admins). Audited, without the address: looking someone up is itself handling their data.
 */
export async function findPersonalData(ctx: ServiceContext, input: PersonQuery): Promise<PersonalData> {
  assertCan(ctx.actor, 'settings.update')
  const { email } = parseInput(PersonQuery, input)
  const kinds = await collect(ctx, email)
  await recordAudit(ctx.db, ctx, {
    action: 'privacy.find',
    targetType: 'person',
    summary: 'Looked up the personal data of a person',
    meta: { found: Object.fromEntries(kinds.filter(kind => kind.records.length).map(kind => [kind.key, kind.records.length])) }
  })
  return { email, kinds: kinds.filter(kind => kind.records.length) }
}

async function collect(ctx: ServiceContext, email: string) {
  const kinds = []
  for (const source of personalDataSources()) {
    const records = await source.find(ctx, email)
    kinds.push({ key: source.key, label: source.label, records, erasable: !!source.erase, ...(source.keepReason ? { keepReason: source.keepReason } : {}) })
  }
  return kinds
}

/**
 * A visitor's own data, for them to download from their account page (GDPR article 15 and 20): the same as an admin
 * finds for their address. No permission of SHADE's: the caller passes the signed-in visitor's account, and only an
 * address Better Auth has verified is accepted (UNAUTHORIZED otherwise), so nobody gets someone else's data by
 * signing up with their address. Audited without the address.
 */
export async function exportOwnPersonalData(ctx: ServiceContext, visitor: { email: string, emailVerified: boolean } | null): Promise<PersonalData> {
  if (!visitor?.emailVerified) throw unauthorized('Sign in to download your data')
  const { email } = parseInput(PersonQuery, { email: visitor.email })
  const kinds = await collect(ctx, email)
  await recordAudit(ctx.db, ctx, {
    action: 'privacy.export-own',
    targetType: 'person',
    summary: 'A visitor downloaded their own data',
    meta: { found: Object.fromEntries(kinds.filter(kind => kind.records.length).map(kind => [kind.key, kind.records.length])) }
  })
  return { email, kinds: kinds.filter(kind => kind.records.length) }
}

/**
 * Deletes everything about one email address that may be deleted (the person's request, GDPR article 17).
 * Permission `settings.update`. Each kind is erased in its own transaction; what the law makes SHADE keep is counted,
 * not deleted. One audit entry with the counts, without the address.
 */
export async function erasePersonalData(ctx: ServiceContext, input: PersonQuery): Promise<ErasedPersonalData> {
  assertCan(ctx.actor, 'settings.update')
  const { email } = parseInput(PersonQuery, input)
  const result: ErasedPersonalData = { deleted: {}, kept: {} }
  for (const source of personalDataSources()) {
    if (source.erase) {
      const erase = source.erase
      const count = await ctx.db.transaction(tx => erase(contextWith(ctx, tx as unknown as ServiceContext['db']), email))
      if (count) result.deleted[source.key] = count
    } else {
      const kept = (await source.find(ctx, email)).length
      if (kept) result.kept[source.key] = kept
    }
  }
  await recordAudit(ctx.db, ctx, {
    action: 'privacy.erase',
    targetType: 'person',
    summary: 'Deleted the personal data of a person on their request',
    meta: { ...result }
  })
  return result
}

/** The context with another database handle (a transaction), keeping the lazy getters intact. */
function contextWith(ctx: ServiceContext, db: ServiceContext['db']): ServiceContext {
  return Object.create(ctx, { db: { value: db } }) as ServiceContext
}

// ─── core sources ───────────────────────────────────────────────────────────────────────────────────────────────

registerPersonalData({
  key: 'visitor-account',
  label: 'privacy.kinds.visitorAccount',
  find: async (ctx, email) => (await ctx.db.select({ name: tables.visitors.name, email: tables.visitors.email, emailVerified: tables.visitors.emailVerified, createdAt: tables.visitors.createdAt })
    .from(tables.visitors).where(eq(tables.visitors.email, email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) })),
  // Sessions and sign-in records go with the account (on delete cascade).
  erase: async (ctx, email) => (await ctx.db.delete(tables.visitors).where(eq(tables.visitors.email, email)).returning({ id: tables.visitors.id })).length
})

// Editors' accounts: removed under Users (which keeps an admin), never from here.
registerPersonalData({
  key: 'editor-account',
  label: 'privacy.kinds.editorAccount',
  keepReason: 'privacy.kinds.editorAccountKept',
  find: async (ctx, email) => (await ctx.db.select({ name: tables.users.name, email: tables.users.email, role: tables.users.role, createdAt: tables.users.createdAt })
    .from(tables.users).where(eq(sql`lower(${tables.users.email})`, email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) }))
})

// What an editor did, by their account: the record of who changed what, kept for its retention period.
registerPersonalData({
  key: 'audit-log',
  label: 'privacy.kinds.auditLog',
  keepReason: 'privacy.kinds.auditLogKept',
  find: async (ctx, email) => (await ctx.db.select({ action: tables.auditLog.action, summary: tables.auditLog.summary, createdAt: tables.auditLog.createdAt })
    .from(tables.auditLog).innerJoin(tables.users, eq(tables.users.id, tables.auditLog.actorId))
    .where(eq(sql`lower(${tables.users.email})`, email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) }))
})

/** Form answers that are this address, so the submission is theirs. */
const submittedBy = (email: string) => sql`exists (select 1 from jsonb_array_elements(${tables.formSubmissions.answers}) as answer where lower(answer->>'value') = ${email})`

registerPersonalData({
  key: 'form-submissions',
  label: 'privacy.kinds.formSubmissions',
  find: async (ctx, email) => (await ctx.db.select({ formId: tables.formSubmissions.formId, answers: tables.formSubmissions.answers, consent: tables.formSubmissions.consent, createdAt: tables.formSubmissions.createdAt })
    .from(tables.formSubmissions).where(submittedBy(email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) })),
  erase: async (ctx, email) => (await ctx.db.delete(tables.formSubmissions).where(submittedBy(email)).returning({ id: tables.formSubmissions.id })).length
})

/** Log entries of emails sent to this address. */
const sentTo = (email: string) => sql`exists (select 1 from jsonb_array_elements_text(${tables.emailLog.to}) as address where lower(address) = ${email})`

registerPersonalData({
  key: 'email-log',
  label: 'privacy.kinds.emailLog',
  find: async (ctx, email) => (await ctx.db.select({ subject: tables.emailLog.subject, source: tables.emailLog.source, status: tables.emailLog.status, createdAt: tables.emailLog.createdAt })
    .from(tables.emailLog).where(sentTo(email)))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) })),
  erase: async (ctx, email) => (await ctx.db.delete(tables.emailLog).where(sentTo(email)).returning({ id: tables.emailLog.id })).length
})

// The backup of an uninstalled plugin holds its rows as they were. Searched as text; never edited (a backup is a
// copy to restore from, and holds other people's data too): it goes as a whole with its retention (decision 26).
registerPersonalData({
  key: 'plugin-backups',
  label: 'privacy.kinds.pluginBackups',
  keepReason: 'privacy.kinds.pluginBackupsKept',
  find: async (ctx, email) => (await ctx.db.select({ plugin: tables.pluginBackups.plugin, version: tables.pluginBackups.version, createdAt: tables.pluginBackups.createdAt })
    .from(tables.pluginBackups).where(ilike(sql`${tables.pluginBackups.data}::text`, likePattern(email))))
    .map(row => ({ ...row, createdAt: toIso(row.createdAt) }))
})
