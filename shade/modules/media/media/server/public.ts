import { requiredFilesPort } from '../../../../kernel/service-ports.ts'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { INVALID_INPUT, validation } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { normalizeUuid } from '../../../../kernel/service-helpers.ts'
import { publicLanguage } from '../../../settings/settings/server/index.ts'
import type { PublishedMedia } from '../shared/media.ts'
import { media as mediaTable, mediaLocales } from './media.sql.ts'
import { db } from './data.ts'

/*
 * Media as the public read API serves it (decision 0003: media's own shape, read by publishing and by entries'
 * public reads alike): absolute URLs, alt text in the page's language with the default language's as fallback.
 */

async function mediaById(ctx: ServiceContext, ids: string[], locale: string | undefined): Promise<Record<string, PublishedMedia>> {
  const keys = [...new Set(ids.map(id => normalizeUuid(id)).filter((id): id is string => !!id))].slice(0, 500)
  if (!keys.length) return {}
  const rows = await db(ctx).select().from(mediaTable).where(and(inArray(mediaTable.id, keys), isNull(mediaTable.deletedAt)))
  const alts = locale
    ? await db(ctx).select().from(mediaLocales).where(and(inArray(mediaLocales.parentId, keys), eq(mediaLocales.locale, locale)))
    : []
  const altOf = new Map(alts.map(row => [row.parentId, row.alt]))
  return Object.fromEntries(rows.map(row => [row.id, {
    id: row.id,
    url: requiredFilesPort(ctx).url(row.storageKey),
    mime: row.mime,
    size: row.size,
    width: row.width,
    height: row.height,
    // Alt text in the language, falling back to the default language's.
    alt: altOf.get(row.id) || row.alt,
    focal: row.focal ?? null,
    variants: row.variants.map(variant => ({ width: variant.width, height: variant.height, format: variant.format, url: requiredFilesPort(ctx).url(variant.storageKey) }))
  } satisfies PublishedMedia]))
}

/** Media by ids (max 100; unknown ids omitted), alt text in `locale`. Permission: `media.read`. */
export async function getPublicMedia(ctx: ServiceContext, ids: string[], locale?: string): Promise<PublishedMedia[]> {
  assertCan(ctx.actor, 'media.read')
  if (ids.length > 100) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'ids', message: 'At most 100 ids', key: 'media.errors.atMostIds' }])
  const byId = await mediaById(ctx, ids, await publicLanguage(ctx, locale))
  // Keyed by the id in lower case, as stored: an id asked in capitals finds its item too.
  return ids.flatMap((id) => {
    const found = byId[normalizeUuid(id) ?? '']
    return found ? [found] : []
  })
}

/** Media by ids for other public reads in a language already checked (`undefined`: the default language). */
export async function publicMediaById(ctx: ServiceContext, ids: string[], locale: string | undefined): Promise<Record<string, PublishedMedia>> {
  return mediaById(ctx, ids, locale)
}
