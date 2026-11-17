import { getTableName } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import { inTransaction, type ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { parseInput, unauthorized } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { PersonQuery, type ErasedPersonalData, type PersonalData } from '../shared/privacy.ts'

/*
 * Personal data per person (decision 0018, known issue 2.7). Core and plugins register sources: each finds what it
 * keeps about an email address, and erases it, or says why the law makes it keep it. Plugin sources apply also
 * while the plugin is switched off: switching off keeps the data.
 */

export interface PersonalDataSource {
  /** Unique key; plugin sources are prefixed with the plugin name (`appointments.appointments`). */
  key: string
  /** Admin translation key of the kind's name. */
  label: string
  /**
   * The person's records, as plain data for the export. `email` is lowercase; `accountIds` are the ids of the user
   * accounts with that address, read before anything is erased (a source that keeps data by account id elsewhere, as
   * the client's programs do, decision 0002 point 14).
   */
  find: (ctx: ServiceContext, email: string, accountIds: readonly string[]) => Promise<unknown[]>
  /** Deletes the person's records; returns how many. Absent when they must be kept (`keepReason`). */
  erase?: (ctx: ServiceContext, email: string, accountIds: readonly string[]) => Promise<number>
  /** Admin translation key: why the records are kept (e.g. bookkeeping law). */
  keepReason?: string
  /**
   * The records are kept outside SHADE's database (the client's programs, decision 0002 point 14): `erase` is called first,
   * before anything in the database is erased, and never inside a transaction, so a slow or failing program never holds
   * one open. One that fails stops the whole erase before SHADE deletes anything; asked again, what was erased already
   * is found no more.
   */
  outsideDatabase?: boolean
  /**
   * The source deletes the accounts themselves (core's user accounts): erased after every other source, so a plugin's
   * rows that refer to an account, which go with it on delete cascade, are still found and counted by its own erase.
   */
  accounts?: boolean
  /**
   * The plugin's tables this source finds and erases. A plugin table with a column referring to an account
   * (`userReference`) must be listed in a source that erases, or the plugin does not load (decision 0011).
   */
  tables?: readonly PgTable[]
}

const sources = new Map<string, PersonalDataSource>()

/**
 * Tables whose rows are people's own accounts (users, decision 0011), by name, registered by the part that owns
 * them. A plugin table referring to one holds that person's data, so the plugin must say how it is found and erased.
 * By name, not by object: a server package's copy of a table still counts.
 */
const accountTables = new Set<string>()

/** Adds a table of people's accounts (the users part's `users`). */
export function registerAccountTable(table: PgTable): void {
  accountTables.add(getTableName(table))
}

/** True for a table of people's accounts. */
export function isAccountTable(table: PgTable): boolean {
  return accountTables.has(getTableName(table))
}

/**
 * Plugin tables referring to accounts that core itself finds, exports and erases by account (a plugin's profile table,
 * decision 0011 point 6), so they need no `personalData` source of the plugin's: each reader, registered by the part
 * that keeps them, names a plugin's such tables by SQL name.
 */
const coveredTableReaders: ((plugin: object) => readonly string[])[] = []

/** Adds a reader of the account tables a part covers for a plugin (users: its profile table). */
export function registerCoveredAccountTables(reader: (plugin: object) => readonly string[]): void {
  coveredTableReaders.push(reader)
}

/** The plugin's tables, by SQL name, whose rows core finds, exports and erases with the account. */
export function coveredAccountTables(plugin: object): Set<string> {
  return new Set(coveredTableReaders.flatMap(reader => reader(plugin)))
}

/**
 * Where people's accounts are found by email address (users, decision 0011), registered by the part that owns them,
 * so data kept by account id (kv's `forUser`) is found and erased with the person without privacy reading that table.
 */
export interface AccountDirectory {
  /** The ids of the accounts with this address (lowercase). */
  idsOf: (db: DbOrTx, email: string) => Promise<string[]>
  /** Which of these ids are accounts. */
  existing: (db: DbOrTx, ids: readonly string[]) => Promise<string[]>
}

let accountDirectory: AccountDirectory | null = null

/** Sets where people's accounts are found (the users part's). */
export function registerAccountDirectory(directory: AccountDirectory): void {
  accountDirectory = directory
}

/** The ids of the accounts with this address; none while no part keeps accounts. */
export async function accountIdsOf(db: DbOrTx, email: string): Promise<string[]> {
  return accountDirectory ? accountDirectory.idsOf(db, email) : []
}

/** Whether this id is a person's account; true while no part keeps accounts (nothing to check against). */
export async function isAccount(db: DbOrTx, id: string): Promise<boolean> {
  return accountDirectory ? (await accountDirectory.existing(db, [id])).includes(id) : true
}

/**
 * Data a part keeps by account id rather than by address (kv's `forUser`, decision 0018): found, exported and erased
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
export async function eraseAccountData(db: DbOrTx, accountIds: readonly string[]): Promise<Record<string, number>> {
  const deleted: Record<string, number> = {}
  if (!accountIds.length) return deleted
  for (const source of accountSources.values()) {
    const count = await source.erase(db, accountIds)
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

/** Forgets a source (the plugin loader's reset before it loads again). */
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
  // What is kept by account id first, by the accounts with the address.
  const ids = await accountIdsOf(ctx.db, email)
  for (const source of accountSources.values()) {
    kinds.push({ key: source.key, label: source.label, records: ids.length ? await source.find(ctx.db, ids) : [], erasable: true })
  }
  for (const source of personalDataSources()) {
    const records = await source.find(ctx, email, ids)
    kinds.push({ key: source.key, label: source.label, records, erasable: !!source.erase, ...(source.keepReason ? { keepReason: source.keepReason } : {}) })
  }
  return kinds
}

/**
 * A user's own data, for them to download from their account page (GDPR article 15 and 20): the same as an admin
 * finds for their address. No permission of SHADE's: the caller passes the user's account, and only a
 * confirmed address is accepted (UNAUTHORIZED otherwise). Confirming takes the link from the email and the account's
 * password (decision 0006), and a password reset confirms by replacing the password and ending every session, so
 * nobody gets someone else's data by signing up with their address. Audited without the address.
 */
export async function exportOwnPersonalData(ctx: ServiceContext, user: { email: string, emailVerified: boolean } | null): Promise<PersonalData> {
  if (!user?.emailVerified) throw unauthorized({ key: 'privacy.errors.signInToDownload' }, 'Sign in to download your data')
  const { email } = parseInput(PersonQuery, { email: user.email })
  const kinds = await collect(ctx, email)
  await recordAudit(ctx.db, ctx, {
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
 * 3. the other sources, and last the accounts themselves (`accounts`), so plugins' rows that refer to one are erased
 *    by their own source, not taken by the cascade unseen.
 * Each kind in the database is erased in its own transaction; what the law makes SHADE keep is counted, not deleted. One
 * audit entry with the counts, without the address; one that fails partway records what went and the source that
 * failed (`failed`), then throws.
 */
export async function erasePersonalData(ctx: ServiceContext, input: PersonQuery): Promise<ErasedPersonalData> {
  assertCan(ctx.actor, 'settings.update')
  const { email } = parseInput(PersonQuery, input)
  const result: ErasedPersonalData = { deleted: {}, kept: {} }
  const ids = await accountIdsOf(ctx.db, email)
  let current: string | undefined
  try {
    // What is kept outside the database goes first, outside any transaction: a failure stops the erase before anything
    // here is deleted.
    for (const source of personalDataSources()) {
      if (!source.outsideDatabase || !source.erase) continue
      current = source.key
      const count = await source.erase(ctx, email, ids)
      if (count) result.deleted[source.key] = count
    }
    // What is kept by account id next, while the accounts with the address can still be found.
    for (const source of accountSources.values()) {
      current = source.key
      const count = ids.length ? await ctx.db.transaction(tx => source.erase(tx, ids)) : 0
      if (count) result.deleted[source.key] = count
    }
    const inDatabase = personalDataSources().filter(source => !(source.outsideDatabase && source.erase))
    for (const source of [...inDatabase.filter(one => !one.accounts), ...inDatabase.filter(one => one.accounts)]) {
      current = source.key
      if (source.erase) {
        const erase = source.erase
        const count = await inTransaction(ctx, txCtx => erase(txCtx, email, ids))
        if (count) result.deleted[source.key] = count
      } else {
        const kept = (await source.find(ctx, email, ids)).length
        if (kept) result.kept[source.key] = kept
      }
    }
  } catch (error) {
    // What went before the failure is gone for good: the audit log says so, and which source failed.
    await recordAudit(ctx.db, ctx, {
      action: 'privacy.erase',
      targetType: 'person',
      summary: 'Deleted part of the personal data of a person on their request: a source failed',
      meta: { ...result, failed: current ?? null }
    })
    throw error
  }
  await recordAudit(ctx.db, ctx, {
    action: 'privacy.erase',
    targetType: 'person',
    summary: 'Deleted the personal data of a person on their request',
    meta: { ...result }
  })
  return result
}

// ─── sources ────────────────────────────────────────────────────────────────────────────────────────────────────
// Every part registers what it keeps (its `server/kept-data.ts`, cleanup step 5); privacy reads no table of its own.
