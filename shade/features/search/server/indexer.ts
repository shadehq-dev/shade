import { createHash } from 'node:crypto'
import { and, eq, ne, sql, type SQL } from 'drizzle-orm'
import type { FieldDescriptor } from '../../../modules/content/fields/index.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { advisoryLock } from '../../../kernel/db/locks.ts'
import { entryIdsPage, readSearchSource, resolveModel, titleOf, type Model, type SearchVersion } from '../../../modules/content/entries/server/index.ts'
import { readLanguages } from '../../../modules/settings/settings/server/index.ts'
import { configName, configSql, normalizeSql } from './language.ts'
import { hasSearchText, jsonTextIn } from './search-text.ts'
import { searchDocuments, type SearchPart } from './search.sql.ts'
import { collectParts } from './text.ts'
import { withDb, inTransaction } from '../../../kernel/context.ts'
import { db } from './data.ts'

/*
 * Keeping the index (decision 0008 points 12.1 and 12.4): an entry's rows are written from its current state, so a job that
 * runs twice or late does no harm. A collection's rows are built again when what they were built under changed.
 */

/** Bumped when the way text is made changes, so every collection is built again. */
const INDEX_VERSION = 1

/** The language codes of the site, the default first. */
export async function siteLanguages(db: DbOrTx): Promise<string[]> {
  const languages = await readLanguages({ db })
  return [languages.default, ...languages.others.map(other => other.code)]
}

/** What a field contributes to the text, without its label or its position. */
function shapeOf(fields: readonly FieldDescriptor[]): unknown[] {
  return fields.map(field => [
    field.name,
    field.kind,
    field.search ?? null,
    field.kind === 'json' ? hasSearchText(field.check) : null,
    field.kind === 'group' || field.kind === 'repeater' ? shapeOf(field.fields) : null
  ])
}

/** What a collection's rows were built under: its fields, its public fields and the languages with their configurations. */
export function fingerprintOf(model: Model, languages: readonly string[]): string {
  const { config } = model
  const state = [INDEX_VERSION, shapeOf(config.fields), config.titleField ?? null, config.slugField ?? null, config.publicApi ? (config.publicApi.fields ?? true) : false, languages.map(language => [language, configName(language)])]
  return createHash('sha256').update(JSON.stringify(state)).digest('hex').slice(0, 32)
}

/** The public fields of a collection: null for every field, undefined when the collection has no public API. */
function publicFieldsOf(model: Model): ReadonlySet<string> | null | undefined {
  const api = model.config.publicApi
  if (!api) return undefined
  return api.fields ? new Set<string>(api.fields) : null
}

/** A row to insert, its vector an SQL expression the insert evaluates. */
type Row = Omit<typeof searchDocuments.$inferInsert, 'vector'> & { vector: SQL }

/** What the search reads of an entry: its working copy and its published version (the type entries does not export). */
type Source = NonNullable<Awaited<ReturnType<typeof readSearchSource>>>

/**
 * The parts of an entry's rows, computed from `source`: per language, for the working row and, when the collection
 * has a public API and the entry is published, for the published row. The plugins' `searchText` texts run here, so
 * their cost is paid before the indexer's transaction, once per field and language (evaluation P44).
 */
async function prepareParts(ctx: ServiceContext, model: Model, source: Source, languages: readonly string[]): Promise<{ working: Record<string, SearchPart[]>, published: Record<string, SearchPart[]> | null }> {
  const visible = publicFieldsOf(model)
  const working: Record<string, SearchPart[]> = {}
  const published: Record<string, SearchPart[]> = {}
  for (const language of languages) {
    working[language] = await collectParts(model.fields, source.working.byLanguage[language]!, { titleField: model.titleField, publicFields: null, jsonText: jsonTextIn(ctx, language) })
    if (source.published && visible !== undefined) {
      published[language] = await collectParts(model.fields, source.published.byLanguage[language]!, { titleField: model.titleField, publicFields: visible ?? null, jsonText: jsonTextIn(ctx, language) })
    }
  }
  return { working, published: source.published && visible !== undefined ? published : null }
}

/** Whether two reads of an entry saw the same versions: nothing changed between them. */
function sameSource(a: Source, b: Source | null): boolean {
  if (!b) return false
  const sameVersion = (one: SearchVersion | null, other: SearchVersion | null) =>
    (one?.versionId ?? null) === (other?.versionId ?? null) && (one?.at.getTime() ?? null) === (other?.at.getTime() ?? null)
  return sameVersion(a.working, b.working) && sameVersion(a.published, b.published)
}

function rowFor(model: Model, id: string, kind: 'published' | 'working', version: SearchVersion, language: string, fingerprint: string, parts: SearchPart[]): Row {
  const data = version.byLanguage[language]!
  const visible = kind === 'published' ? publicFieldsOf(model) ?? null : null
  const config = configSql(language)
  const vector = parts.length
    ? sql.join(parts.map(part => sql`setweight(to_tsvector(${config}, ${normalizeSql(part.text)}), ${part.weight}::"char")`), sql` || `)
    : sql`''::tsvector`
  const titleShown = !visible || (model.titleField !== null && visible.has(model.titleField))
  const slugField = model.config.slugField
  const slugShown = slugField !== undefined && (!visible || visible.has(slugField))
  const slug = slugShown ? data[slugField] : null
  return {
    collection: model.slug,
    entryId: id,
    language,
    kind,
    versionId: version.versionId,
    title: titleShown ? titleOf(model, data) : '',
    slug: typeof slug === 'string' && slug ? slug : null,
    parts,
    vector,
    fingerprint,
    entryAt: version.at
  }
}

/** Removes every row of an entry. */
async function removeEntry(db: DbOrTx, collection: string, id: string): Promise<void> {
  await db.delete(searchDocuments).where(and(eq(searchDocuments.collection, collection), eq(searchDocuments.entryId, id)))
}

/**
 * Writes an entry's rows from its current state: the working copy in every language, and the published version in
 * every language when the collection has a public API and the entry is published. Rows of an entry that is gone,
 * unpublished or of a language the site no longer has are removed. A collection that is no longer loaded is left alone.
 * Two jobs of one entry (a change queued while one runs, a rebuild) take turns (`search.entry:…`), each reading the
 * entry after the other wrote: the later one never writes back what an unpublish took out. The plugins' `searchText`
 * texts are computed before that transaction (evaluation P44), so the lock and the connection are held only for the
 * writes; an entry that changed meanwhile is read again under the lock and its texts are computed there.
 */
export async function indexEntry(ctx: ServiceContext, collection: string, id: string): Promise<void> {
  let model: Model
  try {
    model = resolveModel(collection)
  } catch {
    return
  }
  const languages = await siteLanguages(db(ctx))
  // Before the transaction (evaluation P44): the entry is read and the plugins' `searchText` texts are computed here,
  // once per field and language for both the working and the published row, so the advisory lock and the connection
  // below are held only for the writes.
  const source = await readSearchSource(ctx, collection, id, languages)
  const fingerprint = fingerprintOf(model, languages)
  const prepared = source ? await prepareParts(ctx, model, source, languages) : null
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    await advisoryLock(tx, `search.entry:${collection}:${id}`)
    const current = await readSearchSource(withDb(ctx, tx), collection, id, languages)
    if (!current) {
      await removeEntry(tx, collection, id)
      return
    }
    // The entry changed between the read outside and this one: compute what the rows need here, as before.
    const parts = prepared && sameSource(current, source) ? prepared : await prepareParts(ctx, model, current, languages)
    const rows: Row[] = []
    for (const language of languages) {
      rows.push(rowFor(model, id, 'working', current.working, language, fingerprint, parts.working[language]!))
      if (current.published && publicFieldsOf(model) !== undefined) rows.push(rowFor(model, id, 'published', current.published, language, fingerprint, parts.published![language]!))
    }
    const kinds = [...new Set(rows.map(row => row.kind))]
    await tx.delete(searchDocuments).where(and(
      eq(searchDocuments.collection, collection),
      eq(searchDocuments.entryId, id),
      sql`(${searchDocuments.language} not in (${sql.join(languages.map(language => sql`${language}`), sql`, `)}) or ${searchDocuments.kind} not in (${sql.join(kinds.map(kind => sql`${kind}`), sql`, `)}))`
    ))
    await tx.insert(searchDocuments).values(rows).onConflictDoUpdate({
      target: [searchDocuments.collection, searchDocuments.entryId, searchDocuments.language, searchDocuments.kind],
      set: {
        versionId: sql`excluded.version_id`,
        title: sql`excluded.title`,
        slug: sql`excluded.slug`,
        parts: sql`excluded.parts`,
        vector: sql`excluded.vector`,
        fingerprint: sql`excluded.fingerprint`,
        entryAt: sql`excluded.entry_at`,
        indexedAt: sql`now()`
      }
    })
  })
}

/** How many entries one rebuild job indexes. */
export const REBUILD_PAGE = 20

/**
 * Indexes one page of a collection's entries after `after`; the id to continue from, null at the end. At the end the
 * rows an earlier fingerprint left (entries gone while the index was out of date) are removed.
 */
export async function rebuildPage(ctx: ServiceContext, collection: string, after: string | null): Promise<string | null> {
  let model: Model
  try {
    model = resolveModel(collection)
  } catch {
    return null
  }
  const ids = await entryIdsPage(ctx, collection, after, REBUILD_PAGE)
  for (const id of ids) await indexEntry(ctx, collection, id)
  if (ids.length === REBUILD_PAGE) return ids[ids.length - 1]!
  const fingerprint = fingerprintOf(model, await siteLanguages(db(ctx)))
  await db(ctx).delete(searchDocuments).where(and(eq(searchDocuments.collection, collection), ne(searchDocuments.fingerprint, fingerprint)))
  return null
}

/** Whether a collection's rows must be built (again): it has none, or some were built under something else. */
export async function needsRebuild(db: DbOrTx, model: Model, languages: readonly string[]): Promise<boolean> {
  const fingerprint = fingerprintOf(model, languages)
  const [current] = await db.select({ found: sql<number>`1` }).from(searchDocuments)
    .where(and(eq(searchDocuments.collection, model.slug), eq(searchDocuments.fingerprint, fingerprint))).limit(1)
  if (!current) return (await entryIdsPage({ db }, model.slug, null, 1)).length > 0
  const [stale] = await db.select({ found: sql<number>`1` }).from(searchDocuments)
    .where(and(eq(searchDocuments.collection, model.slug), ne(searchDocuments.fingerprint, fingerprint))).limit(1)
  return !!stale
}
