import { and, eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context.ts'
import { announce } from '../../../kernel/coordination/follow.ts'
import { forbidden, notFound, serviceUnavailable } from '../../../kernel/errors.ts'
import { onCoreEvent } from '../../../kernel/events.ts'
import { assertInPerson } from '../../../kernel/permissions.ts'
import type { Cache, ShadeChannel } from '../../../kernel/ports.ts'
import { teamMemberNames } from '../../team/server/index.ts'
import { can, idColumn, keyOf, notTrashed, type Key } from './entry-rows.ts'
import { column, resolveModel, type Model } from './model.ts'
import type { Row } from './mapping.ts'
import { PRESENCE_HEARTBEAT_MS, type PresentMember } from '../shared/presence.ts'
import './events.ts'

/*
 * Who else has an entry open (decision 0010 point 24, realtime updates on team members' screens; KA2). Each editor that has
 * an entry open and visible says so every `PRESENCE_HEARTBEAT_MS`; the member is kept in the cache (Redis) under the
 * entry for `PRESENCE_TTL_MS`, so a tab that closes without a word is gone within that. A change of who is there, and
 * every save of the entry, is announced on the entry's team topic (`presenceChannel`) between containers; the
 * editors' streams (`apps/api/src/http/controllers/presence.ts`) read again what their member may see.
 *
 * Only team members in person, through the admin's session (`via: 'admin'`), never a token, a plugin or a visitor; and
 * only on entries of collections they may read, checked on every heartbeat and every read.
 */

export { PRESENCE_HEARTBEAT_MS, type PresentMember }

/** How long a member stays without a heartbeat: one missed, and the next one late. */
export const PRESENCE_TTL_MS = 20_000
/** The most members kept on one entry; past it the one heard from longest ago gives way. */
export const PRESENCE_MAX = 50

/** What the cache keeps per entry: each member's name and until when they count as there. */
type Kept = Record<string, { name: string, until: number }>

/** The team topic of an entry: its presence and its saves. */
export function presenceChannel(slug: string, id: string): ShadeChannel {
  return `team:entries:${slug}:${id}`
}

const cacheKey = (slug: string, key: Key) => `entries.presence:${slug}:${key}`

/** The cache, or 503: presence lives in Redis only. */
function cacheOf(ctx: ServiceContext): Cache {
  if (!ctx.cache) throw serviceUnavailable({ key: 'entries.errors.presenceUnavailable' }, 'Who else has this open is not available just now')
  return ctx.cache
}

/**
 * The checks of every presence call: a team member in person through the admin (UNAUTHORIZED, FORBIDDEN), who may read
 * the collection (FORBIDDEN), on an entry that exists and is not in the trash (NOT_FOUND; a singleton not saved yet is
 * there). Answers the model, the entry's key and its last saver.
 */
async function checked(ctx: ServiceContext, slug: string, id: string): Promise<{ model: Model, key: Key, updatedBy: string | null }> {
  assertInPerson(ctx.actor)
  if (ctx.via !== 'admin') throw forbidden({ key: 'entries.errors.presenceInPerson' }, 'Who else has an entry open is for team members in the admin')
  const model = resolveModel(slug)
  can(ctx, model, 'read')
  const key = keyOf(model, id)
  const table = model.main.table
  const rows = await ctx.db.select({ updatedBy: column(table, 'updatedBy') }).from(table).where(and(eq(idColumn(model), key), notTrashed(model))).limit(1) as Row[]
  if (!rows[0] && !model.singleton) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
  return { model, key, updatedBy: (rows[0]?.updatedBy as string | null | undefined) ?? null }
}

/** The members kept on an entry who still count as there at `now`. */
async function keptAt(cache: Cache, slug: string, key: Key, now: number): Promise<Kept> {
  const kept = await cache.get<Kept>(cacheKey(slug, key)) ?? {}
  return Object.fromEntries(Object.entries(kept).filter(([, member]) => member.until > now))
}

/**
 * The editor of `ctx`'s member has the entry open (a heartbeat): kept for `PRESENCE_TTL_MS` more. A member who was not
 * there yet is announced on the entry's topic. A heartbeat that meets another at the same moment may drop it from the
 * cache; its own next heartbeat puts it back.
 */
export async function heartbeatEntry(ctx: ServiceContext, slug: string, id: string, now = Date.now()): Promise<void> {
  const { key } = await checked(ctx, slug, id)
  const actor = ctx.actor!
  const cache = cacheOf(ctx)
  const kept = await keptAt(cache, slug, key, now)
  const joined = !kept[actor.id]
  kept[actor.id] = { name: actor.name, until: now + PRESENCE_TTL_MS }
  const members = Object.entries(kept).sort(([, a], [, b]) => b.until - a.until).slice(0, PRESENCE_MAX)
  await cache.set(cacheKey(slug, key), Object.fromEntries(members), PRESENCE_TTL_MS)
  if (joined) announce(ctx, presenceChannel(slug, String(key)), 'presence')
}

/** The editor of `ctx`'s member closed the entry: gone at once, and announced. */
export async function leaveEntry(ctx: ServiceContext, slug: string, id: string, now = Date.now()): Promise<void> {
  const { key } = await checked(ctx, slug, id)
  const cache = cacheOf(ctx)
  const kept = await keptAt(cache, slug, key, now)
  if (!kept[ctx.actor!.id]) return
  const left = Object.fromEntries(Object.entries(kept).filter(([member]) => member !== ctx.actor!.id))
  if (Object.keys(left).length) await cache.set(cacheKey(slug, key), left, PRESENCE_TTL_MS)
  else await cache.delete(cacheKey(slug, key))
  announce(ctx, presenceChannel(slug, String(key)), 'presence')
}

/** The other team members who have the entry open now, by name. */
export async function entryPresence(ctx: ServiceContext, slug: string, id: string, now = Date.now()): Promise<PresentMember[]> {
  const { key } = await checked(ctx, slug, id)
  const kept = await keptAt(cacheOf(ctx), slug, key, now)
  return Object.entries(kept)
    .filter(([member]) => member !== ctx.actor!.id)
    .map(([member, { name }]) => ({ id: member, name }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

/**
 * Who saved the entry last (`updated_by`), with their name: null for nobody's save (a plugin acting as itself, core's
 * own work), the name null for a member who is gone.
 */
export async function entrySavedBy(ctx: ServiceContext, slug: string, id: string): Promise<{ id: string, name: string | null } | null> {
  const { updatedBy } = await checked(ctx, slug, id)
  if (!updatedBy) return null
  return { id: updatedBy, name: (await teamMemberNames(ctx.db, [updatedBy])).get(updatedBy) ?? null }
}

// Every save of an entry, in any language, from any surface, tells the editors that have it open.
onCoreEvent('entry.saved', 'entries.presence', (ctx, { collection, entry }) => {
  announce(ctx, presenceChannel(collection, entry.id), 'saved')
}, { feature: 'realtime' })
