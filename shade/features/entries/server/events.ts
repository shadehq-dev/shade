// The events entries sends (decision 0014): `entries.entry.*`, written in the change's transaction. The parts above it
// subscribe instead of being called (decision 0003: entries never imports them): search indexes, paths follow moved
// addresses, modules keep their own records of an entry, editors who have the entry open hear of a save.
import * as z from 'zod'
import { eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context.ts'
import { clearContentTags, entryTags } from '../../cache/server/index.ts'
import { defineEvent, emitEvent, subscribe, type ShadeEvent } from '../../../kernel/events/index.ts'
import type { Entry } from '../shared/entries.ts'
import { idColumn, inLanguage, keyOf, readEntries, withLanguageMeta } from './entry-rows.ts'
import type { Row } from './mapping.ts'
import { resolveModel, type Model } from './model.ts'
import { titleOf } from './title.ts'
import { loadTranslations } from './translations.ts'
import { readVersion } from './versions.ts'
import { db } from './data.ts'

/**
 * What an entry event stores (decision 0014 point 8: never the entry itself, which may pass 64 KB): its collection, the
 * version it is about (its latest for a save and a deletion, the one that went live for a publish, the one that was
 * live for an unpublish; null in a collection without drafts), the language a translation was saved in, and its
 * status and title then. Its subject is `{ type: <collection>, id: <entry id> }`.
 */
const EntryEventData = z.strictObject({
  collection: z.string(),
  versionId: z.string().nullable(),
  locale: z.string().optional(),
  status: z.enum(['draft', 'published']),
  title: z.string(),
  /** A save's kind: created, saved (or translated), or restored from the trash. */
  change: z.enum(['create', 'update', 'restore']).optional()
})
export type EntryEventData = z.infer<typeof EntryEventData>

/** What webhooks get of an entry event (Dimitri, 16 November 2026): never its fields' data. */
const EntryEventExternal = z.object({
  collection: z.string(),
  versionId: z.string().nullable(),
  locale: z.string().optional(),
  status: z.enum(['draft', 'published']),
  title: z.string()
})

/**
 * The full view (decision 0014 point 2): the stored data and `entry`, the entry with the data of the event's version (in
 * its language), so a subscriber that runs later gets what was saved then; without a version, the entry as it is now. A
 * deleted entry is read from the trash; one purged since is `entry: null`.
 */
async function fullEntry(ctx: ServiceContext, event: ShadeEvent): Promise<EntryEventView> {
  const { collection, versionId, locale } = event.data as EntryEventData
  const model = resolveModel(collection)
  const key = keyOf(model, event.subject.id)
  const rows = await db(ctx).select().from(model.main.table).where(eq(idColumn(model), key)) as Row[]
  if (!rows[0]) return { ...event.data as EntryEventData, entry: null }
  const [current] = await readEntries(db(ctx), model, rows)
  let entry = current!
  let translations = locale ? (await loadTranslations(db(ctx), model.main, model.fields, rows))[0] ?? {} : {}
  if (versionId && model.versions) {
    const version = await readVersion(db(ctx), model, key, versionId)
    entry = { ...entry, data: version.data }
    translations = version.translations
  }
  return { ...event.data as EntryEventData, entry: locale ? withLanguageMeta(inLanguage(model, entry, locale, translations)) : entry }
}

declare module '../../../kernel/events/shared' {
  interface EventPayloads {
    'entries.entry.saved': EntryEventView
    'entries.entry.published': EntryEventView
    'entries.entry.unpublished': EntryEventView
    'entries.entry.deleted': EntryEventView
  }
}

/** An entry event's full view: its stored data, and the entry as it was in that version (null once purged). */
type EntryEventView = EntryEventData & { entry: Entry | null }

const common = { source: 'entries', data: EntryEventData, full: fullEntry, external: EntryEventExternal }

defineEvent({ ...common, name: 'entries.entry.saved', description: 'A new version of an entry was saved: created, saved, restored from the trash or an earlier version, or translated', externalOptIn: true })
defineEvent({ ...common, name: 'entries.entry.published', description: 'A version of an entry went live' })
defineEvent({ ...common, name: 'entries.entry.unpublished', description: 'An entry was taken off the public API' })
defineEvent({ ...common, name: 'entries.entry.deleted', description: 'An entry was moved to the trash' })

/** The verbs of the entry events. */
type EntryEventVerb = 'saved' | 'published' | 'unpublished' | 'deleted'

/**
 * Emits `entries.entry.<verb>` for `entry` in the transaction `ctx` is on (`withDb(ctx, tx)`), about `versionId`
 * (`EntryEventData`); a translation saved names its language (`entry.meta.locale`).
 */
export async function emitEntryEvent(ctx: ServiceContext, verb: EntryEventVerb, model: Model, entry: Entry, versionId: string | null, change?: EntryEventData['change']): Promise<void> {
  const data: EntryEventData = {
    collection: model.slug,
    versionId,
    ...(entry.meta.locale ? { locale: entry.meta.locale } : {}),
    status: entry.meta.status,
    title: titleOf(model, entry.data),
    ...(change ? { change } : {})
  }
  await emitEvent(ctx, `entries.entry.${verb}`, { type: model.slug, id: entry.id }, data)
}

// The modules' cache drops what it kept of the entry and its collection (decision 0007 point 3: its tags
// `entry:<slug>:<id>` and `collection:<slug>`) before the answer. Lost, it is repaired: a clear that could not be made
// is owed, and every cached value reads as a miss once Redis answers again (`clearContentTags`).
for (const verb of ['saved', 'published', 'unpublished', 'deleted'] as const) {
  subscribe(`entries.entry.${verb}`, 'cache.entries', async (ctx, event) => {
    await clearContentTags(ctx, entryTags((event.data as EntryEventData).collection, event.subject.id))
  }, { delivery: 'immediate', repair: 'a clear that could not be made is owed: every cached value reads as a miss once Redis answers again' })
}
