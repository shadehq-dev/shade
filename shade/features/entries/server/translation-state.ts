import { and, eq, getTableName, inArray } from 'drizzle-orm'
import type * as z from 'zod'
import { fieldType, hasTranslatable, isTranslatable } from '../../../fields/index.ts'
import type { FieldDescriptor } from '../../../fields/index.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { INVALID_INPUT, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { installedPlugins } from '../../../kernel/plugins/loader.ts'
import { registerPluginOwnedData } from '../../../kernel/plugins/owned-data.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { readLanguages } from '../../settings/server/index.ts'
import { TranslationDoneInput } from '../shared/entries.ts'
import { assertWithinLimit } from './entry-groups.ts'
import { can, keyOf, languageOf, lockRow, stable, type Key } from './entry-rows.ts'
import { fieldGuardOf } from './field-rules.ts'
import { loadData, type Data, type ItemIds } from './mapping.ts'
import { resolveModel, type Model } from './model.ts'
import { titleOf } from './title.ts'
import type { Translations } from './translations.ts'
import { entryOutdatedTranslations as outdatedTable } from './translation-state.sql.ts'

/*
 * Per-field translation state (decision 0005 point 7.1). A translated field goes out of date when its default-language
 * text changes after the translation was last saved or marked as done; saving that field's translation changed, or
 * marking it as done, brings it up to date again. Only the out-of-date fields are stored (`entry_outdated_translations`),
 * with repeater items by id, and kept right by every write of the entry's text, so a read is one query.
 */

/** One translatable text: its stored key (repeater items by id), its path as the entry reads (by position) and value. */
interface Text {
  key: string
  path: string
  value: unknown
}

const join = (base: string, name: string) => (base ? `${base}.${name}` : name)

/**
 * Every translatable text in `data` (the default language, or one language's translation), in field order. `ids` maps
 * the item ids in `data` to the rows a write just stored them in.
 */
export function textsOf(fields: readonly FieldDescriptor[], data: Data, ids: ItemIds = new Map(), key = '', path = ''): Text[] {
  const texts: Text[] = []
  for (const field of fields) {
    const value = data[field.name]
    const nested = fieldType(field).nested?.(field)
    if (nested?.table === 'same') {
      texts.push(...textsOf(nested.fields, (value as Data | null) ?? {}, ids, join(key, field.name), join(path, field.name)))
    } else if (nested) {
      if (!hasTranslatable(nested.fields)) continue
      for (const [index, item] of ((value as Data[] | null) ?? []).entries()) {
        if (typeof item.id !== 'string') continue
        const id = ids.get(item.id) ?? item.id
        texts.push(...textsOf(nested.fields, item, ids, join(key, `${field.name}.${id}`), join(path, `${field.name}.${index}`)))
      }
    } else if (isTranslatable(field)) {
      texts.push({ key: join(key, field.name), path: join(path, field.name), value: value ?? null })
    }
  }
  return texts
}

/** An entry's text in every language: the default language's `data` and the others' `translations`. */
export interface EntryText {
  data: Data
  translations: Translations
}

const isEmpty = (value: unknown) => value === null || value === undefined || value === ''
/** `locale` and a text's key as one string. */
const stateKey = (locale: string, key: string) => `${locale}\n${key}`

/**
 * The out-of-date texts after a write from `before` to `after` (`outdated`: before it, as `stateKey`s). Per language and
 * translated text: its translation changed → up to date; else its default-language text changed, or it was out of
 * date already → out of date. Text without a translation, or no longer in the entry, is neither.
 */
export function outdatedAfter(fields: readonly FieldDescriptor[], before: EntryText, after: EntryText, outdated: ReadonlySet<string>, ids: ItemIds = new Map()): Set<string> {
  const valuesOf = (data: Data, mapped?: ItemIds) => new Map(textsOf(fields, data, mapped).map(text => [text.key, text.value]))
  const sourceBefore = valuesOf(before.data)
  const sourceAfter = valuesOf(after.data, ids)
  const next = new Set<string>()
  for (const locale of new Set([...Object.keys(before.translations), ...Object.keys(after.translations)])) {
    const was = valuesOf(before.translations[locale] ?? {})
    const now = valuesOf(after.translations[locale] ?? {}, ids)
    for (const [key, source] of sourceAfter) {
      const text = now.get(key)
      if (isEmpty(text) || stable(text) !== stable(was.get(key))) continue
      const changed = sourceBefore.has(key) && stable(source) !== stable(sourceBefore.get(key))
      if (changed || outdated.has(stateKey(locale, key))) next.add(stateKey(locale, key))
    }
  }
  return next
}

const ofEntry = (slug: string, key: Key) => and(eq(outdatedTable.collection, slug), eq(outdatedTable.entryId, String(key)))

/**
 * Keeps the entry's out-of-date texts right after a write of its text in `tx` (`outdatedAfter`). `ids`: where the write
 * stored the items of `after`.
 */
export async function trackOutdated(tx: DbOrTx, model: Model, key: Key, before: EntryText, after: EntryText, ids?: ItemIds): Promise<void> {
  if (!hasTranslatable(model.fields)) return
  const rows = await tx.select({ locale: outdatedTable.locale, path: outdatedTable.path }).from(outdatedTable).where(ofEntry(model.slug, key))
  const current = new Set(rows.map(row => stateKey(row.locale, row.path)))
  const next = outdatedAfter(model.fields, before, after, current, ids)
  if (next.size === current.size && [...next].every(state => current.has(state))) return
  await tx.delete(outdatedTable).where(ofEntry(model.slug, key))
  if (!next.size) return
  await tx.insert(outdatedTable).values([...next].map((state) => {
    const [locale, path] = state.split('\n') as [string, string]
    return { collection: model.slug, entryId: String(key), locale, path }
  }))
}

/** The paths (as the entry reads) of the entry's out-of-date texts in `locale`; `data` is the entry, `hidden` the fields the reader may not see. */
export async function outdatedIn(db: DbOrTx, model: Model, key: Key, locale: string, data: Data, hidden: ReadonlySet<string>): Promise<string[]> {
  if (!hasTranslatable(model.fields)) return []
  const rows = await db.select({ path: outdatedTable.path }).from(outdatedTable).where(and(ofEntry(model.slug, key), eq(outdatedTable.locale, locale)))
  const keys = new Set(rows.map(row => row.path))
  return textsOf(model.fields, data).filter(text => keys.has(text.key) && !hidden.has(text.path.split('.')[0]!)).map(text => text.path)
}

/** Per entry id: the site's other languages with out-of-date text in it, in the site's order, for a list. */
export async function outdatedLanguages(db: DbOrTx, model: Model, ids: readonly string[], hidden: ReadonlySet<string>): Promise<Map<string, string[]>> {
  const byEntry = new Map<string, string[]>()
  if (!ids.length || !hasTranslatable(model.fields)) return byEntry
  const codes = (await readLanguages(db)).others.map(other => other.code)
  if (!codes.length) return byEntry
  const rows = await db.selectDistinct({ entryId: outdatedTable.entryId, locale: outdatedTable.locale, path: outdatedTable.path }).from(outdatedTable)
    .where(and(eq(outdatedTable.collection, model.slug), inArray(outdatedTable.entryId, [...ids]), inArray(outdatedTable.locale, codes)))
  for (const row of rows) {
    if (hidden.has(row.path.split('.')[0]!)) continue
    const locales = byEntry.get(row.entryId) ?? []
    if (!locales.includes(row.locale)) byEntry.set(row.entryId, [...locales, row.locale])
  }
  for (const [id, locales] of byEntry) byEntry.set(id, codes.filter(code => locales.includes(code)))
  return byEntry
}

/** Forgets an entry's translation state, when the entry is deleted forever. */
export async function forgetOutdated(tx: DbOrTx, slug: string, key: Key): Promise<void> {
  await tx.delete(outdatedTable).where(ofEntry(slug, key))
}

/**
 * Marks one out-of-date translated field as done: its translation stays as it is and is up to date again.
 * - Permission: the collection's update, within the actor's entry limit, on a field their role may change.
 * - `locale`: one of the site's other languages; `path`: a translatable field of the entry, as the entry reads.
 *   VALIDATION otherwise; NOT_FOUND for an entry that isn't there.
 * - Audit `collections.<slug>.update` with `meta.done`, when it was out of date. Returns the language's out-of-date paths.
 */
export async function markTranslationDone(ctx: ServiceContext, slug: string, id: string, input: z.input<typeof TranslationDoneInput>): Promise<{ outdated: string[] }> {
  const model = resolveModel(slug)
  can(ctx, model, 'update')
  const { locale: requested, path } = parseInput(TranslationDoneInput, input)
  const key = keyOf(model, id)
  const guard = fieldGuardOf(ctx, model)
  const field = path.split('.')[0]!
  if (guard.hidden.has(field)) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'path', message: 'Your role may not see or change this field', key: 'entries.errors.fieldHidden' }])
  if (guard.locked.has(field)) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'path', message: 'Your role may read this field, not change it', key: 'entries.errors.fieldReadOnly' }])
  const item = model.config.labels.singular.toLowerCase()
  return ctx.db.transaction(async (tx) => {
    const row = await lockRow(tx, model, key)
    if (!row) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
    await assertWithinLimit(ctx, tx, model, key, row.createdBy as string | null, 'update')
    const locale = await languageOf(tx, requested)
    if (!locale) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'locale', message: 'Choose one of the site’s other languages', key: 'entries.errors.notOtherLanguage' }])
    const [data] = await loadData(tx, model.main, model.fields, [row])
    const text = textsOf(model.fields, data!).find(candidate => candidate.path === path)
    if (!text) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'path', message: `Not a translatable field of this ${item}`, key: 'entries.errors.notTranslatable', params: { item } }])
    const done = await tx.delete(outdatedTable)
      .where(and(ofEntry(model.slug, key), eq(outdatedTable.locale, locale), eq(outdatedTable.path, text.key)))
      .returning({ path: outdatedTable.path })
    if (done.length) {
      await recordAudit(tx, ctx, {
        action: `collections.${model.slug}.update`,
        targetType: model.slug,
        targetId: String(key),
        summary: `Marked the ${locale} text of ${path} in ${item} "${titleOf(model, data!)}" as done`,
        meta: { locale, done: path }
      })
    }
    return { outdated: await outdatedIn(tx, model, key, locale, data!, guard.hidden) }
  })
}

/** The slugs of a plugin's collections. */
const collectionsOf = (plugin: string) => installedPlugins().find(candidate => candidate.name === plugin)?.collections?.map(collection => collection.slug) ?? []

// A plugin's entries' translation state is backed up and forgotten with its collections when it is uninstalled.
registerPluginOwnedData({
  key: 'outdated-translations',
  backup: async (db, plugin): Promise<Record<string, unknown[]>> => {
    const slugs = collectionsOf(plugin)
    return slugs.length ? { [getTableName(outdatedTable)]: await db.select().from(outdatedTable).where(inArray(outdatedTable.collection, slugs)) } : {}
  },
  forget: async (tx, plugin): Promise<Record<string, number>> => {
    const slugs = collectionsOf(plugin)
    if (!slugs.length) return {}
    const gone = await tx.delete(outdatedTable).where(inArray(outdatedTable.collection, slugs)).returning({ id: outdatedTable.entryId })
    return gone.length ? { outdatedTranslations: gone.length } : {}
  }
})
