import { and, eq, inArray } from 'drizzle-orm'
import type { Action } from '../../../../kernel/actions.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { isShadeError, type ShadeError } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import type { FieldDescriptor } from '../../fields/index.ts'
import { serverFieldType } from '../../fields/server/index.ts'
import { assertRoom, assertTeamRoom, hasRoom } from '../../../../modules/operations/limits/server/index.ts'
import { columnName } from '../shared/index.ts'
import { idColumn, notTrashed, trashedIds } from './entry-rows.ts'
import { fieldGuardOf, withoutHidden } from './field-rules.ts'
import type { Row } from './mapping.ts'
import { column, resolveModel } from './model.ts'
import { titleOf } from './title.ts'
import { loadTranslations } from './translations.ts'
import { db } from './data.ts'

/*
 * What a module that loads entries from a file, or writes them to one, needs of the entry engine beyond saving and
 * listing them (decision 0008 point 15; the import module, batch E5): how a cell's text becomes a field's value and back, finding entries by their slug in a language,
 * one language's stored text of an entry, an entry's title, and the room the entries limit leaves. Experimental until a
 * second module uses them (decision 0012 point 6).
 */

/**
 * How a CSV cell's text becomes `field`'s value (decision 0008 point 15.1: numbers with a dot, money in euros, yes or
 * no, dates as the API takes them), or null for a field one cell can't hold (groups, lists, rich text, links, json).
 */
export function fieldFromText(field: FieldDescriptor): ((text: string) => unknown) | null {
  return serverFieldType(field).fromText?.(field) ?? null
}

/**
 * How `field`'s value is written in a CSV cell (money as euros, yes or no as `true`/`false`, an entry or a file by its
 * id), which `fieldFromText` reads back; null for a field one cell can't hold. Not for no value: that is an empty cell.
 */
export function fieldToText(field: FieldDescriptor): ((value: unknown) => string) | null {
  return serverFieldType(field).toText?.(field) ?? null
}

/**
 * The entries of collection `slug` whose slug field holds one of `slugs`, outside the trash, by slug (several ids when
 * the slug is not unique). With `locale` (not the default language): that language's slugs first, and the default
 * language's for a slug no entry has in it. Empty for a collection without a slug field. Permission: read.
 */
export async function findEntriesBySlug(ctx: ServiceContext, slug: string, slugs: readonly string[], options: { locale?: string } = {}): Promise<Map<string, string[]>> {
  const model = resolveModel(slug)
  assertCan(ctx.actor, `collections.${slug}.read` as Action)
  const slugField = model.config.slugField
  const wanted = [...new Set(slugs.filter(value => value !== ''))]
  const found = new Map<string, string[]>()
  if (!slugField || !wanted.length) return found
  const add = (key: string, id: string) => {
    const ids = found.get(key) ?? []
    if (!ids.includes(id)) found.set(key, [...ids, id])
  }
  const locales = model.main.locales['']
  if (options.locale && locales) {
    const translated = await db(ctx).select({ id: column(locales, 'parent_id'), slug: column(locales, columnName(slugField)) }).from(locales)
      .where(and(eq(column(locales, 'locale'), options.locale), inArray(column(locales, columnName(slugField)), wanted))) as { id: string, slug: string }[]
    const inTrash = await trashedIds(db(ctx), model.slug, translated.map(entry => String(entry.id)))
    for (const entry of translated) if (!inTrash.has(String(entry.id))) add(entry.slug, String(entry.id))
  }
  const rest = wanted.filter(value => !found.has(value))
  if (!rest.length) return found
  const slugColumn = column(model.main.table, columnName(slugField))
  const inDefault = await db(ctx).select({ id: idColumn(model), slug: slugColumn }).from(model.main.table)
    .where(and(inArray(slugColumn, rest), notTrashed(model))) as { id: string, slug: string }[]
  for (const entry of inDefault) add(entry.slug, String(entry.id))
  return found
}

/**
 * The stored text of entry `id` in language `locale`: only its fields with text per language, what the actor's role
 * hides left out, and none of the default language's filling the gaps. Empty when it has none in that language.
 * Permission: read.
 */
export async function getEntryText(ctx: ServiceContext, slug: string, id: string, locale: string): Promise<Record<string, unknown>> {
  const model = resolveModel(slug)
  assertCan(ctx.actor, `collections.${slug}.read` as Action)
  const rows = await db(ctx).select().from(model.main.table).where(eq(idColumn(model), id)) as Row[]
  if (!rows.length) return {}
  const [translations] = await loadTranslations(db(ctx), model.main, model.fields, rows)
  return withoutHidden(fieldGuardOf(ctx, model), translations?.[locale] ?? {})
}

/** The title an entry of collection `slug` with `data` shows in lists ('Untitled' without one). */
export function entryTitle(slug: string, data: Record<string, unknown>): string {
  return titleOf(resolveModel(slug), data)
}

/**
 * How many of `wanted` new entries the entries limit (decision 0004 point 15) and the database limit for the team
 * leave room for, as each save would count them, and the refusal the first one past that room would get (null when all
 * fit).
 */
export async function roomForEntries(ctx: ServiceContext, wanted: number): Promise<{ room: number, refusal: ShadeError | null }> {
  if (wanted <= 0) return { room: 0, refusal: null }
  const refused = (error: unknown) => {
    if (!isShadeError(error)) throw error
    return error
  }
  try {
    await assertTeamRoom(ctx, ctx.actor)
  } catch (error) {
    return { room: 0, refusal: refused(error) }
  }
  if (await hasRoom(ctx, 'entries', wanted)) return { room: wanted, refusal: null }
  // The most that fit: the room is a count, so halve the range until it is found.
  let low = 0
  let high = wanted
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (await hasRoom(ctx, 'entries', middle)) low = middle
    else high = middle - 1
  }
  return { room: low, refusal: await assertRoom(ctx, 'entries', low + 1).then(() => null, refused) }
}
