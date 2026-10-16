import { and, eq, inArray } from 'drizzle-orm'
import type { ServiceContext } from '../../../platform/context'
import { tables } from '../../../platform/db'
import { validation } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { normalizeUuid } from '../../../platform/service-helpers'
import { publicLanguage } from '../../settings/server'
import type { PublicMedia } from '../shared/media'

/*
 * Media as the public read API serves it (decision 0048: media's own shape, read by publishing and by entries'
 * public reads alike): absolute URLs, alt text in the page's language with the default language's as fallback.
 */

async function mediaById(ctx: ServiceContext, ids: string[], locale: string | undefined): Promise<Record<string, PublicMedia>> {
  const keys = [...new Set(ids.map(id => normalizeUuid(id)).filter((id): id is string => !!id))].slice(0, 500)
  if (!keys.length) return {}
  const rows = await ctx.db.select().from(tables.media).where(inArray(tables.media.id, keys))
  const alts = locale
    ? await ctx.db.select().from(tables.mediaLocales).where(and(inArray(tables.mediaLocales.parentId, keys), eq(tables.mediaLocales.locale, locale)))
    : []
  const altOf = new Map(alts.map(row => [row.parentId, row.alt]))
  return Object.fromEntries(rows.map(row => [row.id, {
    id: row.id,
    url: ctx.storage.url(row.storageKey),
    mime: row.mime,
    size: row.size,
    width: row.width,
    height: row.height,
    // Alt text in the language, falling back to the default language's.
    alt: altOf.get(row.id) || row.alt,
    focal: row.focal ?? null,
    variants: row.variants.map(variant => ({ width: variant.width, height: variant.height, format: variant.format, url: ctx.storage.url(variant.storageKey) }))
  } satisfies PublicMedia]))
}

/** Media by ids (max 100; unknown ids omitted), alt text in `locale`. Permission: `media.read`. */
export async function getPublicMedia(ctx: ServiceContext, ids: string[], locale?: string): Promise<PublicMedia[]> {
  assertCan(ctx.actor, 'media.read')
  if (ids.length > 100) throw validation('Invalid input', [{ path: 'ids', message: 'At most 100 ids' }])
  const byId = await mediaById(ctx, ids, await publicLanguage(ctx.db, locale))
  return ids.flatMap(id => byId[id] ? [byId[id]] : [])
}

/** Media by ids for other public reads in a language already checked (`undefined`: the default language). */
export async function publicMediaById(ctx: ServiceContext, ids: string[], locale: string | undefined): Promise<Record<string, PublicMedia>> {
  return mediaById(ctx, ids, locale)
}
