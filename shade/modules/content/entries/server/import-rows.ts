import { eq } from 'drizzle-orm'
import { bumpCounter } from '../../../../kernel/counters/index.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { INVALID_INPUT, validation } from '../../../../kernel/errors.ts'
import { fieldType, type FieldDescriptor } from '../../fields/index.ts'
import { insertSnapshot } from './collections.ts'
import { db } from './data.ts'
import { can, idColumn, keyOf, type Key } from './entry-rows.ts'
import type { ExportedEntry } from './export-rows.ts'
import { toColumns, writeLists, type Data } from './mapping.ts'
import { resolveModel, type Model } from './model.ts'
import { translationSchema, writeTranslations, type Translations } from './translations.ts'
import { assertReferencesExist, underData, validateData } from './validate.ts'
import { writeEntryReferences } from './refs.ts'

/*
 * Loading a content export's entries into an empty instance (decision 0007 point 11.12), the other half of
 * `exportEntriesPage`: ids, status and times kept, the published version and the draft as two versions (only the
 * current ones were exported). Relations are foreign keys, and entries point at each other (pages at parts, posts at
 * posts), so it runs in two passes over every collection: `importEntryShell` writes each entry with its relations empty,
 * then `importEntryContent` writes it whole. Every value goes through the collection's schema and checks, as a save
 * does; the import's caller checks the collection's fields against the export's first. Items of lists get new ids, as
 * every version's items do. No audit entry or hook per entry: the import is audited as a whole.
 */

/** `data` with every relation left empty, in groups and lists too: the first pass. */
function withoutRelations(fields: readonly FieldDescriptor[], data: Data): Data {
  const out: Data = { ...data }
  for (const field of fields) {
    const value = out[field.name]
    if (value === null || value === undefined) continue
    if (field.kind === 'relation') {
      out[field.name] = field.many ? [] : null
      continue
    }
    const nested = fieldType(field).nested?.(field)
    if (!nested) continue
    out[field.name] = nested.table === 'same'
      ? withoutRelations(nested.fields, value as Data)
      : (value as Data[]).map(item => withoutRelations(nested.fields, item))
  }
  return out
}

/** Each language's text through the collection's translation schema. */
function checkedTranslations(model: Model, translations: Translations): Translations {
  const schema = translationSchema(model.fields, 'draft')
  const out: Translations = {}
  for (const [locale, text] of Object.entries(translations)) {
    const parsed = schema.safeParse(text)
    if (!parsed.success) throw validation(INVALID_INPUT, `Invalid ${locale} text`, underData(parsed.error))
    out[locale] = parsed.data as Translations[string]
  }
  return out
}

const working = (entry: ExportedEntry) => entry.draft ?? { data: entry.data, translations: entry.translations }

function prepared(ctx: ServiceContext, slug: string, entry: ExportedEntry): { model: Model, key: Key } {
  const model = resolveModel(slug)
  can(ctx, model, 'create')
  return { model, key: keyOf(model, entry.id) }
}

/**
 * The first pass: the entry's row with its id and times, its relations empty, no lists, text or versions. In the import's
 * transaction (`tx`). Permission: the collection's `create`; VALIDATION for data its schema refuses.
 */
export async function importEntryShell(ctx: ServiceContext, tx: DbOrTx, slug: string, entry: ExportedEntry): Promise<void> {
  // As content, on the import's transaction: the collection's tables are content's, a module's opened to it.
  tx = db({ db: tx })
  const { model, key } = prepared(ctx, slug, entry)
  const data = await validateData(ctx, tx, model, withoutRelations(model.fields, working(entry).data), 'draft', { entryId: String(key), storedData: async () => undefined })
  await tx.insert(model.main.table).values({ ...toColumns(model.fields, data), id: key, createdAt: new Date(entry.createdAt), updatedAt: new Date(entry.updatedAt) } as never)
  // The entries counter (RS5h): one more entry of this collection, in the import's transaction.
  await bumpCounter(tx, slug, 'entries', 1)
  // The references index (RS5f): this pass's references (relations empty), in the import's transaction.
  await writeEntryReferences(tx, slug, String(key), 'latest', model.fields, data)
}

/**
 * The second pass, once every entry has its row: the working copy whole (relations, lists, every language's text) and,
 * with drafts, the published version and the draft as versions, the entry's status and times as exported. In the
 * import's transaction (`tx`). Permission: the collection's `create`; VALIDATION for data its schema or checks refuse,
 * or references to media or entries that are not there.
 */
export async function importEntryContent(ctx: ServiceContext, tx: DbOrTx, slug: string, entry: ExportedEntry): Promise<void> {
  tx = db({ db: tx })
  const { model, key } = prepared(ctx, slug, entry)
  const check = async (data: Data) => {
    const valid = await validateData(ctx, tx, model, data, 'draft', { entryId: String(key), storedData: async () => undefined })
    await assertReferencesExist(tx, model, valid)
    return valid
  }
  const current = { data: await check(working(entry).data), translations: checkedTranslations(model, working(entry).translations) }
  await tx.update(model.main.table).set(toColumns(model.fields, current.data) as never).where(eq(idColumn(model), key))
  const ids = await writeLists(tx, model.main, model.fields, key, current.data)
  if (Object.keys(current.translations).length) await writeTranslations(tx, model.main, model.fields, key, current.translations, ids)
  // The references index (RS5f): the working copy's references, in the import's transaction.
  await writeEntryReferences(tx, slug, String(key), 'latest', model.fields, current.data)
  const times = { createdAt: new Date(entry.createdAt), updatedAt: new Date(entry.updatedAt) }
  if (!model.versions) {
    await tx.update(model.main.table).set(times as never).where(eq(idColumn(model), key))
    return
  }

  const published = entry.status === 'published'
  const live = published && entry.draft ? { data: await check(entry.data), translations: checkedTranslations(model, entry.translations) } : current
  const publishedVersionId = published ? await insertSnapshot(tx, model, key, live.data, live.translations, 'Imported', null) : null
  const latestVersionId = publishedVersionId && !entry.draft ? publishedVersionId : await insertSnapshot(tx, model, key, current.data, current.translations, 'Imported', null)
  await tx.update(model.main.table).set({
    ...times,
    status: published ? 'published' : 'draft',
    latestVersionId,
    publishedVersionId,
    publishedAt: entry.publishedAt ? new Date(entry.publishedAt) : null
  } as never).where(eq(idColumn(model), key))
  // The references index (RS5f): when published, the published version's references too.
  if (published) await writeEntryReferences(tx, slug, String(key), 'published', model.fields, live.data)
}
