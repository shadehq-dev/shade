import { count, inArray, like, sql } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context'
import type { DbOrTx } from '../../../kernel/db'
import { onCoreEvent } from '../../../kernel/events'
import { SYSTEM_ACTOR_ID } from '../../audit/server'
import { readSiteSettings } from '../../settings/server'
import { hasAddresses, languagesOf, publicAddresses } from './addresses'
import { publicPaths } from './paths.sql'
import './hooks'

/*
 * Moved addresses (decision 0013). SHADE remembers where every entry with an address was last public, per
 * language (`public_paths`). After a publish it compares that with where they are now and tells the plugins
 * (`onAddressesMoved`): the website plugin's redirects send an old path to the new one, and drop the redirect of a
 * path that is an address again. Entries that went offline keep their last path, so republishing them under a new
 * slug is a move too.
 */

/** One entry whose address in a language is not where it was: `from` is null for one that has an address for the first time. */
export interface AddressMove {
  collection: string
  id: string
  locale: string
  title: string
  from: string | null
  to: string
}

/**
 * Compares where every entry with an address is with where it was, remembers where it is now, and fires
 * `onAddressesMoved` with what changed (after the change is stored). Reads as the system (every public address).
 */
export async function followPublicPaths(ctx: ServiceContext): Promise<AddressMove[]> {
  // The caller's context with the system as actor; the rest is read through, only when used.
  const system = Object.create(ctx, { actor: { value: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'System' } } }) as ServiceContext
  const current = await publicAddresses(system, languagesOf(await readSiteSettings(ctx.db)))
  const moves: AddressMove[] = []
  await ctx.db.transaction(async (tx) => {
    const stored = new Map((await tx.select().from(publicPaths)).map(row => [row.key, row.path]))
    for (const address of current) {
      const before = stored.get(`${address.id}:${address.locale}`)
      if (before === address.path) continue
      moves.push({ collection: address.collection, id: address.id, locale: address.locale, title: address.title, from: before ?? null, to: address.path })
    }
    if (current.length) {
      const rows = current.map(address => ({ key: `${address.id}:${address.locale}`, path: address.path }))
      for (let at = 0; at < rows.length; at += 500) {
        const batch = rows.slice(at, at + 500)
        await tx.delete(publicPaths).where(inArray(publicPaths.key, batch.map(row => row.key)))
        await tx.insert(publicPaths).values(batch)
      }
    }
  })
  if (moves.length) await ctx.hooks.run(ctx, 'onAddressesMoved', { moves, live: [...new Set(current.map(address => address.path))] })
  return moves
}

// Where a deleted entry was last public is no longer needed: nothing can move it any more (decision 0013).
onCoreEvent('entry.deleted', 'paths.moves', async (ctx, { id }) => {
  await ctx.db.delete(publicPaths).where(like(publicPaths.key, `${id}:%`))
})

// An entry with an address that was published may have moved (decision 0013), whichever route published it.
onCoreEvent('entry.published', 'paths.moves', async (ctx, { collection }) => {
  if (hasAddresses(collection)) await followPublicPaths(ctx)
})

/**
 * Whether `path` is one of the site's addresses (a published entry with an address, in any language), for code that
 * should only count real addresses (analytics). True for every path until the first publish fills the list.
 */
export async function isSitePath(db: DbOrTx, path: string): Promise<boolean> {
  const [paths] = await db.select({ total: count(), known: count(sql`case when ${publicPaths.path} = ${path} then 1 end`) }).from(publicPaths)
  return !paths || paths.total === 0 || paths.known > 0
}

/** Whether the entry `id` has an address on the site now (it was public at its last publish), as forms ask of the page a submission came from. */
export async function hasPublicAddress(db: DbOrTx, id: string): Promise<boolean> {
  // Ids are UUIDs: anything else (a `%` or `_` included) has no address.
  if (!/^[0-9a-f-]{36}$/i.test(id)) return false
  const [row] = await db.select({ key: publicPaths.key }).from(publicPaths).where(like(publicPaths.key, `${id.toLowerCase()}:%`)).limit(1)
  return !!row
}
