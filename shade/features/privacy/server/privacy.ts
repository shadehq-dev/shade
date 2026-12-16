import { getTableName } from 'drizzle-orm'
import { recordAuditAlone } from '../../../kernel/events/index.ts'
import type { PgTable } from 'drizzle-orm/pg-core'
import { inTransaction, type ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { parseInput, unauthorized } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { PersonQuery, type ErasedPersonalData, type PersonalData } from '../shared/privacy.ts'
import { db } from './data.ts'
import { eraseEventsNaming, findEventsNaming } from '../../../kernel/events/kept-data.ts'
import type { DataContext } from '../../../kernel/data/module-data.ts'

/*
 * Personal data per person (decision 0017, known issue 2.7). Core and modules register sources: each finds what it
 * keeps about an email address, and erases it, or says why the law makes it keep it. Module sources apply also
 * while the module is switched off: switching off keeps the data.
 */

export interface PersonalDataSource {
  /** Unique key; module sources are prefixed with the module name (`appointments.appointments`). */
  key: string
  /** Admin translation key of the kind's name. */
  label: string
  /**
   * The person's records, as plain data for the export. `email` is lowercase; `accountIds` are the ids of the user
   * accounts with that address, read before anything is erased (a source that keeps data by account id elsewhere, as
   * the client's programs do, decision 0006 point 2); `contactIds` the ids of the person's contacts (decision 0002
   * point 24: the contact of that address and those linked to the accounts), for tables with a `contactReference`.
   */
  find: (ctx: ServiceContext, email: string, accountIds: readonly string[], contactIds: readonly string[]) => Promise<unknown[]>
  /**
   * Deletes the person's records; returns how many. Absent when they must all be kept (`keepReason`). With a
   * `keepReason` too, it deletes what may go, and what `find` still returns afterwards is counted as kept.
   */
  erase?: (ctx: ServiceContext, email: string, accountIds: readonly string[], contactIds: readonly string[]) => Promise<number>
  /** Admin translation key: why the records (with `erase`, the ones it leaves) are kept (e.g. bookkeeping law). */
  keepReason?: string
  /**
   * The records are kept outside SHADE's database (the client's programs, decision 0006 point 2): `erase` is called first,
   * before anything in the database is erased, and never inside a transaction, so a slow or failing program never holds
   * one open. One that fails stops the whole erase before SHADE deletes anything; asked again, what was erased already
   * is found no more.
   */
  outsideDatabase?: boolean
  /**
   * The source deletes the accounts themselves (core's accounts): erased after every other source, so a module's
   * rows that refer to an account, which go with it on delete cascade, are still found and counted by its own erase.
   */
  accounts?: boolean
  /**
   * The source deletes the contacts themselves (core's contacts, decision 0002 point 24): erased after the other
   * sources and before the accounts, so the rows that refer to a contact are gone first.
   */
  contacts?: boolean
  /**
   * The module's tables this source finds and erases. A module table with a column referring to an account
   * (`accountReference`, decision 0009) or to a contact (`contactReference`, decision 0002 point 24) must be listed in a
   * source that erases, or the module does not load.
   */
  tables?: readonly PgTable[]
}

const sources = new Map<string, PersonalDataSource>()

/**
 * Tables whose rows are people's own accounts (accounts, decision 0009), by name, registered by the part that owns
 * them. A module table referring to one holds that person's data, so the module must say how it is found and erased.
 * By name, not by object: a server package's copy of a table still counts.
 */
const accountTables = new Set<string>()

/** Adds a table of people's accounts (the accounts part's `accounts`). */
export function registerAccountTable(table: PgTable): void {
  accountTables.add(getTableName(table))
}

/** True for a table of people's accounts. */
export function isAccountTable(table: PgTable): boolean {
  return accountTables.has(getTableName(table))
}

/**
 * Module tables referring to accounts that core itself finds, exports and erases by account (a module's profile table,
 * decision 0009 point 16), so they need no `personalData` source of the module's: each reader, registered by the part
 * that keeps them, names a module's such tables by SQL name.
 */
const coveredTableReaders: ((plugin: object) => readonly string[])[] = []

/** Adds a reader of the account tables a part covers for a module (accounts: its profile table). */
export function registerCoveredAccountTables(reader: (plugin: object) => readonly string[]): void {
  coveredTableReaders.push(reader)
}

/** The module's tables, by SQL name, whose rows core finds, exports and erases with the account. */
export function coveredAccountTables(plugin: object): Set<string> {
  return new Set(coveredTableReaders.flatMap(reader => reader(plugin)))
}

/**
 * Where people's accounts are found by email address (accounts, decision 0009), registered by the part that owns them,
 * so data kept by account id (kv's `forAccount`) is found and erased with the person without privacy reading that table.
 */
export interface AccountDirectory {
  /** The ids of the accounts with this address (lowercase). */
  idsOf: (db: DbOrTx, email: string) => Promise<string[]>
  /** Which of these ids are accounts. */
  existing: (db: DbOrTx, ids: readonly string[]) => Promise<string[]>
}

let accountDirectory: AccountDirectory | null = null

/** Sets where people's accounts are found (the accounts part's). */
export function registerAccountDirectory(directory: AccountDirectory): void {
  accountDirectory = directory
}

/**
 * Tables of contacts (decision 0002 point 24), by name, registered by the part that owns them: a module table referring
 * to one holds that person's data, as one referring to an account does.
 */
const contactTables = new Set<string>()

/** Adds a table of contacts (the contacts part's `contacts`). */
export function registerContactTable(table: PgTable): void {
  contactTables.add(getTableName(table))
}

/** True for a table of contacts. */
export function isContactTable(table: PgTable): boolean {
  return contactTables.has(getTableName(table))
}

/**
 * Tables of organisations (decision 0009 point 27), by name, registered by the part that owns them (accounts): a module
 * table whose rows go with an organisation (`organisationReference`) holds people's data too, so a personal data source
 * must list it.
 */
const organisationTables = new Set<string>()

/** Adds a table of organisations (the accounts part's `organisations`). */
export function registerOrganisationTable(table: PgTable): void {
  organisationTables.add(getTableName(table))
}

/** True for a table of organisations. */
export function isOrganisationTable(table: PgTable): boolean {
  return organisationTables.has(getTableName(table))
}

/** Where a person's contacts are found (the contacts part's), so privacy reads no table of its own. */
export interface ContactDirectory {
  /** The ids of the contact with this address (lowercase) and of those linked to these accounts. */
  idsOf: (db: DbOrTx, email: string, accountIds: readonly string[]) => Promise<string[]>
}

let contactDirectory: ContactDirectory | null = null

/** Sets where contacts are found (the contacts part's). */
export function registerContactDirectory(directory: ContactDirectory): void {
  contactDirectory = directory
}

/** The ids of the person's contacts; none while no part keeps contacts. */
export async function contactIdsOf(db: DbOrTx, email: string, accountIds: readonly string[]): Promise<string[]> {
  return contactDirectory ? contactDirectory.idsOf(db, email, accountIds) : []
}

/** The ids of the accounts with this address; none while no part keeps accounts. */
export async function accountIdsOf(ctx: DataContext, email: string): Promise<string[]> {
  return accountDirectory ? accountDirectory.idsOf(db(ctx), email) : []
}

/** Whether this id is a person's account; true while no part keeps accounts (nothing to check against). */
export async function isAccount(ctx: DataContext, id: string): Promise<boolean> {
  return accountDirectory ? (await accountDirectory.existing(db(ctx), [id])).includes(id) : true
}

/**
 * Data a part keeps by account id rather than by address (kv's `forAccount`, decision 0017): found, exported and erased
 * with the person (by the accounts with their address), and erased when the account itself is deleted
 * (`eraseAccountData`).
 */
export interface AccountDataSource {
  key: string
  /** Admin translation key of the kind's name. */
  label: string
  find: (db: DbOrTx, accountIds: readonly string[]) => Promise<unknown[]>
  /** Deletes the accounts' records; returns how many. */
  erase: (db: DbOrTx, accountIds: readonly string[]) => Promise<number>
}

const accountSources = new Map<string, AccountDataSource>()

/** Adds data kept by account id. Throws for a key that is taken by it or by a source by address. */
export function registerAccountData(source: AccountDataSource): void {
  if (accountSources.has(source.key) || sources.has(source.key)) throw new Error(`Personal data "${source.key}" is already registered`)
  accountSources.set(source.key, source)
}

/**
 * Deletes what every part keeps by these account ids (`registerAccountData`), in the caller's transaction: the part that
 * deletes an account calls it, so a deleted account leaves nothing behind (an admin's delete, a person deleting their
 * own). Returns the counts by kind.
 */
export async function eraseAccountData(ctx: DataContext, accountIds: readonly string[]): Promise<Record<string, number>> {
  const deleted: Record<string, number> = {}
  if (!accountIds.length) return deleted
  for (const source of accountSources.values()) {
    const count = await source.erase(db(ctx), accountIds)
    if (count) deleted[source.key] = count
  }
  return deleted
}

/** Adds a source. Throws for a key that is taken, and for a source that neither erases nor says why it keeps. */
export function registerPersonalData(source: PersonalDataSource): void {
  if (sources.has(source.key) || accountSources.has(source.key)) throw new Error(`Personal data "${source.key}" is already registered`)
  if (!source.erase && !source.keepReason) throw new Error(`Personal data "${source.key}" needs erase or a keepReason`)
  sources.set(source.key, source)
}

/** Forgets a source (the module loader's reset before it loads again). */
export function unregisterPersonalData(key: string): void {
  sources.delete(key)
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
  await recordAuditAlone(ctx, ctx, {
    action: 'privacy.find',
    targetType: 'person',
    summary: 'Looked up the personal data of a person',
    meta: { found: Object.fromEntries(kinds.filter(kind => kind.records.length).map(kind => [kind.key, kind.records.length])) }
  })
  return { email, kinds: kinds.filter(kind => kind.records.length) }
}

async function collect(ctx: ServiceContext, email: string) {
  const kinds = []
  // What is kept by account id first, by the accounts with the address.
  const ids = await accountIdsOf(ctx, email)
  const contactIds = await contactIdsOf(db(ctx), email, ids)
  for (const source of accountSources.values()) {
    kinds.push({ key: source.key, label: source.label, records: ids.length ? await source.find(db(ctx), ids) : [], erasable: true })
  }
  for (const source of personalDataSources()) {
    const records = await source.find(ctx, email, ids, contactIds)
    kinds.push({ key: source.key, label: source.label, records, erasable: !!source.erase, ...(source.keepReason ? { keepReason: source.keepReason } : {}) })
  }
  return kinds
}

/**
 * A user's own data, for them to download from their account page (GDPR article 15 and 20): the same as an admin
 * finds for their address. No permission of SHADE's: the caller passes the signed-in user's account, which is always one
 * with a confirmed address (`readAccountSession`), or null (UNAUTHORIZED). Confirming takes the link from the email and the account's
 * password (decision 0010), and a password reset confirms by replacing the password and ending every session, so
 * nobody gets someone else's data by signing up with their address. Audited without the address.
 */
export async function exportOwnPersonalData(ctx: ServiceContext, user: { email: string } | null): Promise<PersonalData> {
  if (!user) throw unauthorized({ key: 'privacy.errors.signInToDownload' }, 'Sign in to download your data')
  const { email } = parseInput(PersonQuery, { email: user.email })
  const kinds = await collect(ctx, email)
  await recordAuditAlone(ctx, ctx, {
    action: 'privacy.export-own',
    targetType: 'person',
    summary: 'A user downloaded their own data',
    meta: { found: Object.fromEntries(kinds.filter(kind => kind.records.length).map(kind => [kind.key, kind.records.length])) }
  })
  return { email, kinds: kinds.filter(kind => kind.records.length) }
}

/**
 * Deletes everything about one email address that may be deleted (the person's request, GDPR article 17).
 * Permission `settings.update`. In this order, so a failure leaves SHADE's own data in place to be erased again:
 * 1. the sources kept outside the database (`outsideDatabase`, the client's programs), outside any transaction: one
 *    that fails stops the erase here, with its reason;
 * 2. what is kept by account id, while the accounts with the address can still be found;
 * 3. the other sources, then the contacts (`contacts`, decision 0002 point 24) and last the accounts themselves
 *    (`accounts`), so modules' rows that refer to one are erased by their own source, not taken by the cascade unseen.
 *    A contact that rows the law keeps still refer to stays, counted as kept.
 * Each kind in the database is erased in its own transaction; what the law makes SHADE keep is counted, not deleted. One
 * audit entry with the counts, without the address; one that fails partway records what went and the source that
 * failed (`failed`), then throws.
 */
export async function erasePersonalData(ctx: ServiceContext, input: PersonQuery): Promise<ErasedPersonalData> {
  assertCan(ctx.actor, 'settings.update')
  const { email } = parseInput(PersonQuery, input)
  const result: ErasedPersonalData = { deleted: {}, kept: {} }
  const ids = await accountIdsOf(ctx, email)
  // Read once, before anything is erased: the contacts go after the rows that refer to them.
  const contactIds = await contactIdsOf(db(ctx), email, ids)
  let current: string | undefined
  try {
    // What is kept outside the database goes first, outside any transaction: a failure stops the erase before anything
    // here is deleted.
    for (const source of personalDataSources()) {
      if (!source.outsideDatabase || !source.erase) continue
      current = source.key
      const count = await source.erase(ctx, email, ids, contactIds)
      if (count) result.deleted[source.key] = count
    }
    // What is kept by account id next, while the accounts with the address can still be found.
    for (const source of accountSources.values()) {
      current = source.key
      const count = ids.length ? await inTransaction(ctx, inTx => source.erase(db(inTx), ids)) : 0
      if (count) result.deleted[source.key] = count
    }
    const inDatabase = personalDataSources().filter(source => !(source.outsideDatabase && source.erase))
    const order = [
      ...inDatabase.filter(one => !one.accounts && !one.contacts),
      ...inDatabase.filter(one => one.contacts && !one.accounts),
      ...inDatabase.filter(one => one.accounts)
    ]
    for (const source of order) {
      current = source.key
      if (source.erase) {
        const erase = source.erase
        const count = await inTransaction(ctx, txCtx => erase(txCtx, email, ids, contactIds))
        if (count) result.deleted[source.key] = count
      }
      // What the law keeps: all of a source without `erase`, what one with both left.
      if (source.keepReason) {
        const kept = (await source.find(ctx, email, ids, contactIds)).length
        if (kept) result.kept[source.key] = kept
      }
    }
  } catch (error) {
    // What went before the failure is gone for good: the audit log says so (or that nothing went), and which source
    // failed.
    const what = Object.keys(result.deleted).length ? 'part of the personal data' : 'no personal data'
    await recordAuditAlone(ctx, ctx, {
      action: 'privacy.erase',
      targetType: 'person',
      summary: `Deleted ${what} of a person on their request: a source failed`,
      meta: { ...result, failed: current ?? null }
    })
    throw error
  }
  await recordAuditAlone(ctx, ctx, {
    action: 'privacy.erase',
    targetType: 'person',
    summary: 'Deleted the personal data of a person on their request',
    meta: { ...result }
  })
  return result
}

// The kernel's event bus: a module's event may name a person in its data (decision 0017), found and erased through
// the kernel's functions over its table, so privacy reads no table of its own.
registerPersonalData({
  key: 'events',
  label: 'privacy.kinds.events',
  find: async (ctx, email) => findEventsNaming(db(ctx), email),
  erase: async (ctx, email) => eraseEventsNaming(db(ctx), email)
})

// ─── sources ────────────────────────────────────────────────────────────────────────────────────────────────────
// Every part registers what it keeps (its `server/kept-data.ts`, cleanup step 5); privacy reads no table of its own.
