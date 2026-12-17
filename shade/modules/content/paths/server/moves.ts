import { inArray, like, or, sql } from 'drizzle-orm'
import * as z from 'zod'
import { inTransaction, systemContext, withDb, type ServiceContext } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { advisoryLock } from '../../../../kernel/db/locks.ts'
import { buildsHere } from '../../../../kernel/rebuild-lease.ts'
import { rebuildPortQuiet } from '../../../../kernel/service-ports.ts'
import { registerCoreSchedule } from '../../../../kernel/schedules/registry.ts'
import { defineEvent, emitEvents, extendExternalView, subscribe } from '../../../../kernel/events/index.ts'
import { readSiteSettings } from '../../../settings/settings/server/index.ts'
import { rebuildReason, resolveModel } from '../../entries/server/index.ts'
import { entryPaths, hasAddresses, languagesOf, movedAddresses, publicAddresses, sourceAddresses, type PublishedAddress } from './addresses.ts'
import { publicPaths } from './paths.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * Moved addresses (decision 0012). SHADE remembers where every entry with an address was last public, per
 * language (`public_paths`). After a publish it compares that with where they are now and tells the modules
 * (`paths.addresses.moved`): the website module's redirects send an old path to the new one, and drop the redirect of a
 * path that is an address again. Entries that went offline keep their last path, so republishing them under a new
 * slug is a move too. After a publish only what it may have moved is read, where the sources can say (`moved`, read and
 * publish speed RP3); otherwise, and for a follow that names no entry, every address.
 *
 * The same follow keeps each address's summary in the index (title, noindex, dates) and whether it is public now, so
 * `publicAddresses` reads the index instead of every source. A row is written when anything of it changed, a title on
 * the same path included; only a changed path is a move. When it runs is the README's "Freshness".
 */

/** The moves one `paths.addresses.moved` carries: a template's slug may move thousands, and an event is at most 64 KB. */
const MOVES_PER_EVENT = 100

const AddressMoveData = z.strictObject({ collection: z.string(), id: z.string(), locale: z.string(), title: z.string(), from: z.string().nullable(), to: z.string() })

declare module '../../../../kernel/events/shared' {
  interface EventPayloads {
    /** Each move, and every path that is a public address when it is heard (`live`). */
    'paths.addresses.moved': { moves: AddressMove[], live: string[] }
  }
}

// Entries with an address are not where they were (decision 0012), after a publish: each move. The full view adds every
// path that is a public address now (`live`), read when it is delivered (decision 0014).
defineEvent({
  name: 'paths.addresses.moved',
  source: 'paths',
  description: 'Pages or items with an address moved: each from where it was to where it is now',
  data: z.strictObject({ moves: z.array(AddressMoveData).max(MOVES_PER_EVENT) }),
  full: async (ctx, event) => {
    // Every address that is public now, as the follow stored them.
    const addresses = await publicAddresses(systemContext(ctx, 'paths.moves', ctx.via), languagesOf(await readSiteSettings(ctx)))
    return { ...(event.data as object), live: [...new Set(addresses.map(address => address.path))] }
  },
  external: true
})

/** One entry whose address in a language is not where it was: `from` is null for one that has an address for the first time. */
export interface AddressMove {
  collection: string
  id: string
  locale: string
  title: string
  from: string | null
  to: string
}

/** An address as the index keeps it. */
type Stored = Omit<typeof publicPaths.$inferSelect, 'key' | 'updatedAt'>

const keyOf = (address: PublishedAddress) => `${address.id}:${address.locale}`

/** The index's row of a public address. */
const rowOf = (address: PublishedAddress): Stored & { key: string } => ({
  key: keyOf(address),
  path: address.path,
  live: true,
  collection: address.collection,
  slug: address.slug,
  title: address.title,
  noindex: address.noindex,
  entryPublishedAt: address.publishedAt,
  entryUpdatedAt: address.updatedAt
})

/** Whether the stored row says what the source says now (a row of an address that went offline never does). */
function storedAs(row: Stored | undefined, address: PublishedAddress): boolean {
  return !!row && row.live && row.path === address.path && row.collection === address.collection && row.slug === address.slug
    && row.title === address.title && row.noindex === address.noindex && row.entryPublishedAt === address.publishedAt && row.entryUpdatedAt === address.updatedAt
}

/** A row gone offline keeps only its key and its last path (where the entry was last public); the summary goes. */
const OFFLINE = { live: false, collection: '', slug: '', title: '', noindex: false, entryPublishedAt: '', entryUpdatedAt: '' }

const storedColumns = {
  key: publicPaths.key,
  path: publicPaths.path,
  live: publicPaths.live,
  collection: publicPaths.collection,
  slug: publicPaths.slug,
  title: publicPaths.title,
  noindex: publicPaths.noindex,
  entryPublishedAt: publicPaths.entryPublishedAt,
  entryUpdatedAt: publicPaths.entryUpdatedAt
}

/**
 * Compares where every entry with an address is with where it was, remembers where it is now with its summary, and
 * emits `paths.addresses.moved` with what moved, in the same transaction (`MOVES_PER_EVENT` moves an event). Reads as
 * the system (every public address).
 * One at a time (an advisory lock), reading the addresses inside it (a follow of every address first reads them without
 * the lock, and returns at once when the index already says what they say, `allStored`): two publishes finishing
 * together (two editors, a release's items) tell each move once, and the second finds what the first stored.
 * `published`: the entry whose publish or unpublish this follows. Then only the addresses it may have moved are read
 * and compared (`movedAddresses`), and only their rows, the entry's own rows and the rows at their paths are read from
 * `public_paths`; every address is read when a source can't say, or when another entry's row holds one of those paths
 * in that language (who keeps a path two entries claim is the full read's to decide).
 * A stored public address the read no longer gives goes offline (`live` false, its last path kept): any such row after
 * a full read, the entry's own after a read of what it moved.
 */
export async function followPublicPaths(ctx: ServiceContext, published?: { collection: string, id: string }): Promise<AddressMove[]> {
  const moves: AddressMove[] = []
  if (!published && await allStored(ctx)) return moves
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await advisoryLock(tx, 'paths.moves')
    // The caller's context with the system as actor, on this transaction; the rest is read through, only when used.
    const here = withDb(ctx, tx)
    const system = systemContext(here, 'paths.moves', ctx.via)
    const languages = languagesOf(await readSiteSettings(withDb(ctx, tx)))
    const some = published ? await movedAddresses(system, languages, published) : null
    const partial = some ? await storedAt(tx, some, published!.id) : null
    const addresses = partial ? some! : await sourceAddresses(system, languages)
    const stored = partial ?? new Map((await tx.select(storedColumns).from(publicPaths)).map(row => [row.key, row]))
    for (const address of addresses) {
      const before = stored.get(keyOf(address))?.path
      if (before === address.path) continue
      moves.push({ collection: address.collection, id: address.id, locale: address.locale, title: address.title, from: before ?? null, to: address.path })
    }
    // Only what changed is written: the rest are stored as they are, and rewriting them all made every publish slow.
    const rows = addresses.filter(address => !storedAs(stored.get(keyOf(address)), address)).map(rowOf)
    for (let at = 0; at < rows.length; at += 500) {
      await tx.insert(publicPaths).values(rows.slice(at, at + 500)).onConflictDoUpdate({
        target: publicPaths.key,
        set: { path: sql`excluded.path`, live: true, collection: sql`excluded.collection`, slug: sql`excluded.slug`, title: sql`excluded.title`, noindex: sql`excluded.noindex`, entryPublishedAt: sql`excluded.entry_published_at`, entryUpdatedAt: sql`excluded.entry_updated_at`, updatedAt: new Date() }
      })
    }
    // What is public no more: a full read knows of every row, a read of what one entry moved only of that entry's.
    const now = new Set(addresses.map(keyOf))
    const gone = [...stored].filter(([key, row]) => row.live && !now.has(key) && (!partial || key.startsWith(`${published!.id}:`))).map(([key]) => key)
    for (let at = 0; at < gone.length; at += 500) {
      await tx.update(publicPaths).set({ ...OFFLINE, updatedAt: new Date() }).where(inArray(publicPaths.key, gone.slice(at, at + 500)))
    }
    // Together (`emitEvents`, read and publish speed RP4): a template's move writes dozens of them.
    const parts: { moves: AddressMove[] }[] = []
    for (let at = 0; at < moves.length; at += MOVES_PER_EVENT) parts.push({ moves: moves.slice(at, at + MOVES_PER_EVENT) })
    await emitEvents(here, parts.map(data => ({ name: 'paths.addresses.moved', subject: { type: 'paths', id: 'addresses' }, data })))
  })
  return moves
}

/**
 * Follows every address (`followPublicPaths` without an entry): when the worker starts, on the schedule, after a module
 * switch. A move found here is on no publish's rebuild, so it asks for one; the rebuild trigger's own follow before a
 * burst calls `followPublicPaths` itself and never asks.
 */
export async function followEveryAddress(ctx: ServiceContext): Promise<AddressMove[]> {
  const moves = await followPublicPaths(ctx)
  if (moves.length) rebuildPortQuiet(ctx).request('Addresses moved', null)
  return moves
}

/**
 * Whether the index says what every source says now (every address stored with its summary, and no other row public),
 * read without the lock. Then a follow of every address has nothing to store or tell, and does not wait for another
 * follow or hold the others up while the addresses are read (the full read is the slow part). Only that answer is
 * trusted outside the lock: any difference, a stale read included, goes on to the locked read, which decides. An
 * address that changed after it was read has its own publish's follow to say so.
 */
async function allStored(ctx: ServiceContext): Promise<boolean> {
  const system = systemContext(ctx, 'paths.moves', ctx.via)
  const addresses = await sourceAddresses(system, languagesOf(await readSiteSettings(ctx)))
  const rows = await db(ctx).select(storedColumns).from(publicPaths)
  const stored = new Map(rows.map(row => [row.key, row]))
  if (!addresses.every(address => storedAs(stored.get(keyOf(address)), address))) return false
  const now = new Set(addresses.map(keyOf))
  return rows.every(row => !row.live || now.has(row.key))
}

/**
 * The stored rows of `addresses`, of the entry `id` in every language, and the rows at their paths, by key; null when
 * another entry's row holds one of those paths in that language (only a full read can say who keeps it).
 */
async function storedAt(tx: DbOrTx, addresses: readonly PublishedAddress[], id: string): Promise<Map<string, Stored> | null> {
  const keys = new Set(addresses.map(keyOf))
  const own = like(publicPaths.key, `${id}:%`)
  const rows = await tx.select(storedColumns).from(publicPaths)
    .where(addresses.length ? or(own, inArray(publicPaths.key, [...keys]), inArray(publicPaths.path, [...new Set(addresses.map(address => address.path))])) : own)
  const claims = new Set(addresses.map(address => `${address.locale} ${address.path}`))
  for (const row of rows) {
    if (!keys.has(row.key) && claims.has(`${row.key.slice(row.key.lastIndexOf(':') + 1)} ${row.path}`)) return null
  }
  return new Map(rows.map(row => [row.key, row]))
}

/** The path moves (one queue) run on the worker whose trigger builds what they ask for. */
const rebuildsHere = (ctx: ServiceContext) => buildsHere(rebuildPortQuiet(ctx))

// Where a deleted entry was last public is no longer needed: nothing can move it any more (decision 0012). Under the
// same lock as `followPublicPaths`: one that read the addresses before the delete stores them first, and this then
// removes the entry's.
// Durable (decision 0014): delivered on the worker after the commit, even when the request that deleted it stopped.
subscribe('entries.entry.deleted', 'paths.moves', async (ctx, event) => {
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await advisoryLock(tx, 'paths.moves')
    await tx.delete(publicPaths).where(like(publicPaths.key, `${event.subject.id}:%`))
  })
}, { claimsHere: rebuildsHere })

// An entry with an address that was published may have moved (decision 0012), whichever route published it. Durable,
// so a publish whose request stopped after its commit still tells the modules (decision 0014).
//
// The publish's rebuild is asked for here, once the addresses are followed (decision 0014): the moves' deliveries are
// written by then, and the rebuild trigger waits for them, so a site never builds without its redirects. With more than
// one worker, only the one that holds the rebuild lease claims the moves (`kernel/rebuild-lease.ts`), whose trigger builds.
subscribe('entries.entry.published', 'paths.moves', async (ctx, event) => {
  const { collection, title } = event.data as { collection: string, title: string }
  if (!hasAddresses(collection)) return
  await followPublicPaths(ctx, { collection, id: event.subject.id })
  const model = resolveModel(collection)
  if (model.config.publicApi) rebuildPortQuiet(ctx).request(rebuildReason(model, 'publish', title), event.causedBy?.kind === 'member' ? event.causedBy.id : null)
}, { claimsHere: rebuildsHere })

// An entry taken offline leaves the address list (its rows go offline, their paths kept), and a save of a collection
// without drafts is live at once, so its summary may have changed (a title). Neither moves an address: the rebuild is
// asked by the rebuild trigger's own subscriber, which follows every address again before it builds.
subscribe('entries.entry.unpublished', 'paths.moves', async (ctx, event) => {
  const { collection } = event.data as { collection: string }
  if (hasAddresses(collection)) await followPublicPaths(ctx, { collection, id: event.subject.id })
}, { claimsHere: rebuildsHere })
subscribe('entries.entry.saved', 'paths.moves', async (ctx, event) => {
  const { collection } = event.data as { collection: string }
  if (hasAddresses(collection) && !resolveModel(collection).drafts) await followPublicPaths(ctx, { collection, id: event.subject.id })
}, { claimsHere: rebuildsHere })

/** How often every address is followed again, whatever happened: no change the events miss stays in the index longer. */
export const FOLLOW_EVERY_MS = 15 * 60 * 1000

// The index can't drift for good (a language made public, a module switched, a deploy that changed a collection, a
// path a publish freed for another entry): every quarter of an hour the worker follows every address, which costs one
// read of the sources when nothing changed (`allStored`).
registerCoreSchedule({
  name: 'paths.follow',
  intervalMs: FOLLOW_EVERY_MS,
  run: async (ctx: ServiceContext): Promise<void> => {
    await followEveryAddress(ctx)
  }
})

// What webhooks get of an entry event names its address (decision 0014; Dimitri, 16 November 2026): where it is (or was
// last) public in the event's language, or null for an entry without one.
extendExternalView('entries.entry.', async (ctx, event, data) => {
  const languages = languagesOf(await readSiteSettings(ctx))
  const locale = typeof data.locale === 'string' ? data.locale : languages.default
  // Where it is public now, read as the system; else where it was last public (an unpublish, a deletion).
  const now = (await entryPaths(systemContext(ctx, 'paths.moves', ctx.via), languages, [{ collection: String(data.collection), id: event.subject.id }], locale)).get(event.subject.id)
  if (now) return { ...data, path: now }
  const [row] = await db(ctx).select({ path: publicPaths.path }).from(publicPaths).where(sql`${publicPaths.key} = ${`${event.subject.id}:${locale}`}`)
  return { ...data, path: row?.path ?? null }
})

/**
 * Whether `path` is one of the site's addresses (a published entry with an address, in any language), for code that
 * should only count real addresses (analytics). True for every path until the first publish fills the list.
 */
export async function isSitePath(ctx: DataContext, path: string): Promise<boolean> {
  // Two EXISTS, each stopping at the first row it finds, not a count over every address (analytics asks on every hit).
  const [row] = await db(ctx).execute<{ known: boolean, any: boolean }>(sql`select exists (select 1 from ${publicPaths} where ${publicPaths.path} = ${path}) as known, exists (select 1 from ${publicPaths}) as any`)
  return !row || row.known || !row.any
}

/** Whether the entry `id` has an address on the site now (it was public at its last publish), as forms ask of the page a submission came from. */
export async function hasPublicAddress(ctx: DataContext, id: string): Promise<boolean> {
  // Ids are UUIDs: anything else (a `%` or `_` included) has no address.
  if (!/^[0-9a-f-]{36}$/i.test(id)) return false
  const [row] = await db(ctx).select({ key: publicPaths.key }).from(publicPaths).where(like(publicPaths.key, `${id.toLowerCase()}:%`)).limit(1)
  return !!row
}
