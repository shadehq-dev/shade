// The events entries sends. Two ways while the bus is built (decision 0051, batch P2b): the core events on the kernel's
// `CoreEvents` (decision 0004: the part that sends an event declares it), after the change committed, which the parts
// above it listen to (redirects follow moved addresses, search indexes); and the catalog events of the bus
// (`entries.entry.*`), written in the change's transaction. The parts above move to the bus in P2b's second part.
import * as z from 'zod'
import { eq } from 'drizzle-orm'
import type { ServiceContext } from '../../../kernel/context.ts'
import { defineEvent, emitEvent, type ShadeEvent } from '../../events/server/index.ts'
import type { Entry } from '../shared/entries.ts'
import { idColumn, inLanguage, keyOf, readEntries } from './entry-rows.ts'
import type { Row } from './mapping.ts'
import { resolveModel, type Model } from './model.ts'
import { titleOf } from './title.ts'
import { loadTranslations } from './translations.ts'
import { readVersion } from './versions.ts'

declare module '../../../kernel/events' {
  interface CoreEvents {
    /** A new version of an entry was saved: created, saved, restored, or saved in another language (`entry.meta.locale`). */
    'entry.saved': { collection: string, entry: Entry }
    /** An entry's version went live (any collection). */
    'entry.published': { collection: string, entry: Entry }
    /** An entry was taken off the public API. */
    'entry.unpublished': { collection: string, entry: Entry }
    /** An entry was deleted; `data` is its working copy as it was. */
    'entry.deleted': { collection: string, id: string, data: Record<string, unknown> }
  }
}

/**
 * What an entry event stores (decision 0051 point 8: never the entry itself, which may pass 64 KB): its collection, the
 * version it is about (its latest for a save and a deletion, the one that went live for a publish, the one that was
 * live for an unpublish; null in a collection without drafts), the language a translation was saved in, and its
 * status and title then. Its subject is `{ type: <collection>, id: <entry id> }`.
 */
export const EntryEventData = z.strictObject({
  collection: z.string(),
  versionId: z.string().nullable(),
  locale: z.string().optional(),
  status: z.enum(['draft', 'published']),
  title: z.string()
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
 * The full view (decision 0051 point 2): `{ collection, entry }`, the entry with the data of the event's version (in its
 * language), so a subscriber that runs later gets what was saved then; without a version, the entry as it is now. A
 * deleted entry is read from the trash; one purged since is `entry: null`.
 */
async function fullEntry(ctx: ServiceContext, event: ShadeEvent): Promise<{ collection: string, entry: Entry | null }> {
  const { collection, versionId, locale } = event.data as EntryEventData
  const model = resolveModel(collection)
  const key = keyOf(model, event.subject.id)
  const rows = await ctx.db.select().from(model.main.table).where(eq(idColumn(model), key)) as Row[]
  if (!rows[0]) return { collection, entry: null }
  const [current] = await readEntries(ctx.db, model, rows)
  let entry = current!
  let translations = locale ? (await loadTranslations(ctx.db, model.main, model.fields, rows))[0] ?? {} : {}
  if (versionId && model.versions) {
    const version = await readVersion(ctx.db, model, key, versionId)
    entry = { ...entry, data: version.data }
    translations = version.translations
  }
  return { collection, entry: locale ? inLanguage(model, entry, locale, translations) : entry }
}

const common = { source: 'entries', data: EntryEventData, full: fullEntry, external: EntryEventExternal }

defineEvent({ ...common, name: 'entries.entry.saved', description: 'A new version of an entry was saved: created, saved, restored from the trash or an earlier version, or translated', externalOptIn: true })
defineEvent({ ...common, name: 'entries.entry.published', description: 'A version of an entry went live' })
defineEvent({ ...common, name: 'entries.entry.unpublished', description: 'An entry was taken off the public API' })
defineEvent({ ...common, name: 'entries.entry.deleted', description: 'An entry was moved to the trash' })

/** The verbs of the entry events. */
export type EntryEventVerb = 'saved' | 'published' | 'unpublished' | 'deleted'

/**
 * Emits `entries.entry.<verb>` for `entry` in the transaction `ctx` is on (`withDb(ctx, tx)`), about `versionId`
 * (`EntryEventData`); a translation saved names its language (`entry.meta.locale`).
 */
export async function emitEntryEvent(ctx: ServiceContext, verb: EntryEventVerb, model: Model, entry: Entry, versionId: string | null): Promise<void> {
  const data: EntryEventData = {
    collection: model.slug,
    versionId,
    ...(entry.meta.locale ? { locale: entry.meta.locale } : {}),
    status: entry.meta.status,
    title: titleOf(model, entry.data)
  }
  await emitEvent(ctx, `entries.entry.${verb}`, { type: model.slug, id: entry.id }, data)
}
