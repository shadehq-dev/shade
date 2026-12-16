import { buildEntrySchema, columnName, propertyName } from '../shared/index.ts'
import { and, eq, getTableColumns, isNotNull, ne } from 'drizzle-orm'
import type * as z from 'zod'
import type { ValidationIssue } from '../../../../kernel/common.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { advisoryLock } from '../../../../kernel/db/locks.ts'
import { fromZodError, INVALID_INPUT, validation } from '../../../../kernel/errors.ts'
import { holdsJson, type FieldDescriptor } from '../../fields/index.ts'
import type { Data } from './mapping.ts'
import { idColumn, type Key } from './entry-rows.ts'
import type { Model } from './model.ts'
import { collectReferences, missingReferenceIssues } from './refs.ts'
import { saveCheckIssues } from './save-checks.ts'
import { runFieldCheck, type FieldCheckContext } from './field-checks.ts'
import { column } from './model.ts'

/*
 * What an entry's data must satisfy before it is saved or published: the collection's schema, every json field's
 * check, the owner's save checks, the references that must exist and a published slug that is free.
 */

/** A Zod error's issues with their paths under `data.`, as they appear in the request body; keys carried (decision 0003 point 19). */
export const underData = (error: z.ZodError): ValidationIssue[] =>
  (fromZodError(error).issues ?? []).map(issue => ({ ...issue, path: issue.path ? `data.${issue.path}` : 'data' }))

/** Which entry a write is for, and how its stored data is read (absent: a publish, which checks a saved version again). */
interface ValidateOptions {
  /** The entry's id; absent or null: a new entry. */
  entryId?: string | null
  /** The entry's data as it is stored, which a json field's check may read (`undefined` for a new entry). */
  storedData?: () => Promise<unknown>
}

/**
 * Validates entry data: the collection's Zod schema in `mode`, then every json field with its module's check
 * (decision 0008): the value each gives back replaces the input. `ctx` is the caller's; `db` is where to read (a
 * publish's transaction). Throws VALIDATION with every issue.
 */
export async function validateData(ctx: ServiceContext, db: DbOrTx, model: Model, data: unknown, mode: 'draft' | 'publish', options: ValidateOptions = {}): Promise<Data> {
  const parsed = buildEntrySchema(model.config, mode).safeParse(data)
  if (!parsed.success) throw validation(INVALID_INPUT, 'Invalid input', underData(parsed.error))
  const value = parsed.data as Data
  const issues: ValidationIssue[] = []
  if (holdsJson(model.fields)) {
    // A publish (no stored data given) checks the version going live again; anything else is someone's change.
    const read = options.storedData
    let stored: Promise<unknown> | undefined
    const storedData = read ? () => (stored ??= read()) : async () => undefined
    const context = { ctx, db, collection: model.slug, entryId: options.entryId ?? null, data: { ...value }, mode, stage: read ? 'save' as const : 'publish' as const }
    issues.push(...await checkJsonFields(model.fields, value, 'data', context, storedData))
  }
  if (issues.length) throw validation({ key: 'entries.errors.invalidContent' }, 'Invalid content', issues)
  return value
}

/** The stored value of field `name` of `stored` (entry data, a group's or a repeater item's), or undefined. */
const storedField = (stored: unknown, name: string): unknown => (stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>)[name] : undefined)

/**
 * The entry's json fields, in groups and repeaters too: each value through its module's check (`field-checks.ts`), the
 * value it gives back in its place. `stored` reads the stored value of the same place (`storedField`).
 */
async function checkJsonFields(fields: readonly FieldDescriptor[], data: Data, base: string, context: Omit<FieldCheckContext, 'path'>, stored: () => Promise<unknown>): Promise<ValidationIssue[]> {
  const issues: ValidationIssue[] = []
  for (const field of fields) {
    const value = data[field.name]
    const at = `${base}.${field.name}`
    const storedHere = async () => storedField(await stored(), field.name)
    if (field.kind === 'json') {
      const result = await runFieldCheck(field.check, value, { ...context, path: at }, storedHere)
      if (result.ok) data[field.name] = result.value
      else issues.push(...result.issues)
    } else if (field.kind === 'group' && value) {
      issues.push(...await checkJsonFields(field.fields, value as Data, at, context, storedHere))
    } else if (field.kind === 'repeater' && Array.isArray(value)) {
      for (const [index, item] of value.entries()) {
        const storedItem = async () => {
          const items = await storedHere()
          return Array.isArray(items) ? (items as readonly unknown[])[index] : undefined
        }
        issues.push(...await checkJsonFields(field.fields, item as Data, `${at}.${index}`, context, storedItem))
      }
    }
  }
  return issues
}

export async function assertReferencesExist(db: DbOrTx, model: Model, data: Data): Promise<void> {
  const issues = await missingReferenceIssues(db, collectReferences(model.fields, data))
  if (issues.length) throw validation({ key: 'entries.errors.referencesGone' }, 'Some referenced items no longer exist', issues)
}
/** The collection owner's save checks (`save-checks.ts`): VALIDATION with their issues under `data.`. */
export async function assertSaveChecks(ctx: ServiceContext, tx: DbOrTx, model: Model, key: Key | null, data: Data): Promise<void> {
  const issues = await saveCheckIssues(tx, model.slug, { id: key === null ? null : String(key), data }, ctx)
  if (issues.length) throw validation(INVALID_INPUT, 'Invalid input', issues.map(issue => ({ ...issue, path: issue.path ? `data.${issue.path}` : 'data' })))
}
/**
 * The slug must be free among what is live, not only among the latest versions: a page renamed in a draft keeps its old
 * slug live until it is published, and another page publishing that slug would give two pages one address. The same
 * holds for each translated slug of `versionId`, in its own language. Live slugs have no unique index (they live in
 * versions), so each slug is locked first (`entries.slug:…`, in one order): two publishes of one slug take turns, and
 * the second finds the first live.
 */
export async function publishedSlugIssues(tx: DbOrTx, model: Model, key: Key, versionId: string, data: Record<string, unknown>): Promise<ValidationIssue[]> {
  const field = model.config.slugField
  if (!field || !model.versions) return []
  const value = data[field]
  const main = model.main.table
  const versions = model.versions.table
  const locales = model.versions.locales['']
  const slugColumn = columnName(field)
  const translated = locales && getTableColumns(locales)[propertyName(slugColumn)]
    ? (await tx.select({ locale: column(locales, 'locale'), slug: column(locales, slugColumn) }).from(locales)
        .where(and(eq(column(locales, 'parent_id'), versionId), isNotNull(column(locales, slugColumn)))) as { locale: string, slug: string }[]).filter(row => row.slug)
    : []
  const lockKeys = [...(typeof value === 'string' && value ? [`:${value}`] : []), ...translated.map(row => `${row.locale}:${row.slug}`)]
  for (const lockKey of lockKeys.sort()) await advisoryLock(tx, `entries.slug:${model.slug}:${lockKey}`)

  const taken = (slug: string, language?: string) => ({ path: `data.${field}`, message: `Another published ${model.config.labels.singular.toLowerCase()} has the address "${slug}"${language ? ` in ${language}` : ''}: change one of the two first` })
  const issues: ValidationIssue[] = []
  if (typeof value === 'string' && value) {
    const [other] = await tx.select({ id: idColumn(model) }).from(main)
      .innerJoin(versions, eq(column(main, 'published_version_id'), column(versions, 'id')))
      .where(and(eq(column(versions, columnName(field)), value), ne(idColumn(model), key)))
      .limit(1)
    if (other) issues.push(taken(value))
  }
  if (locales) for (const { locale, slug } of translated) {
    const [other] = await tx.select({ id: idColumn(model) }).from(main)
      .innerJoin(locales, eq(column(main, 'published_version_id'), column(locales, 'parent_id')))
      .where(and(eq(column(locales, 'locale'), locale), eq(column(locales, slugColumn), slug), ne(idColumn(model), key)))
      .limit(1)
    if (other) issues.push(taken(slug, locale))
  }
  return issues
}
