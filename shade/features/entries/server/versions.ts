import { and, count, desc, eq } from 'drizzle-orm'
import type * as z from 'zod'
import type { FieldChange } from '../shared/diff.ts'
import type { EntryVersion, EntryVersionSummary } from '../shared/entries.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { ListQuery, type Paginated } from '../../../kernel/common.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import { notFound, parseInput } from '../../../kernel/errors.ts'
import { normalizeUuid, pageOf, toIso } from '../../../kernel/service-helpers.ts'
import { readLanguages } from '../../../modules/settings/settings/server/index.ts'
import { teamMemberNames } from '../../../modules/team/team/server/index.ts'
import { diffEntryData } from './diff.ts'
import { fieldGuardOf, shown, withoutHidden } from './field-rules.ts'
import { can, idColumn, inLanguage, keyOf, languageOf, notTrashed, type Key } from './entry-rows.ts'
import { loadData, type Row } from './mapping.ts'
import { column, resolveModel, type Model } from './model.ts'
import { loadTranslations, type Translations } from './translations.ts'
import { db } from './data.ts'

/*
 * An entry's version history, read: the list, one snapshot with its text in a language, and what changed between two
 * (`compareEntryVersions`). Restoring one is a write and stays in collections.ts.
 */

/** Version history, newest first, without data. Permission: read. NOT_FOUND for unknown entries. */
export async function listEntryVersions(
  ctx: ServiceContext,
  slug: string,
  id: string,
  query: z.input<typeof ListQuery>
): Promise<Paginated<EntryVersionSummary>> {
  const model = resolveModel(slug)
  can(ctx, model, 'read')
  return listVersions(ctx, model, id, query)
}

async function listVersions(ctx: ServiceContext, model: Model, id: string, query: z.input<typeof ListQuery>): Promise<Paginated<EntryVersionSummary>> {
  const key = keyOf(model, id)
  const parsed = parseInput(ListQuery, query)
  const [row] = await db(ctx).select().from(model.main.table).where(and(eq(idColumn(model), key), notTrashed(model))) as Row[]
  if (!row) throw notFound({ key: 'entries.errors.notFound', params: { item: model.config.labels.singular } }, `${model.config.labels.singular} not found`)
  if (!model.versions) return { items: [], total: 0, page: parsed.page, perPage: parsed.perPage }

  const versions = model.versions.table
  const where = eq(column(versions, 'parent_id'), key)
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    db(ctx)
      .select({
        id: column(versions, 'id'),
        note: column(versions, 'version_note'),
        authorId: column(versions, 'version_author_id'),
        createdAt: column(versions, 'version_created_at')
      })
      .from(versions)
      .where(where)
      .orderBy(desc(column(versions, 'version_created_at')), desc(column(versions, 'id')))
      .limit(limit)
      .offset(offset) as Promise<{ id: string, note: string | null, authorId: string | null, createdAt: Date }[]>,
    db(ctx).select({ value: count() }).from(versions).where(where)
  ])
  const names = await teamMemberNames(ctx, rows.map(version => version.authorId))
  return {
    items: rows.map(version => ({
      id: version.id,
      entryId: String(key),
      note: version.note,
      authorId: version.authorId,
      authorName: (version.authorId && names.get(version.authorId)) || null,
      createdAt: toIso(version.createdAt),
      isPublished: version.id === row.publishedVersionId
    })),
    total: total?.value ?? 0,
    page: parsed.page,
    perPage: parsed.perPage
  }
}

/**
 * One snapshot with data (preview, diff), without the fields the actor's role hides (decision 0010 point 18).
 * Permission: read. NOT_FOUND unless it belongs to the entry.
 */
export async function getEntryVersion(ctx: ServiceContext, slug: string, id: string, versionId: string, options: { locale?: string } = {}): Promise<EntryVersion> {
  const model = resolveModel(slug)
  can(ctx, model, 'read')
  return shown(fieldGuardOf(ctx, model), await readVersionIn(db(ctx), model, id, versionId, options.locale))
}

/** A version with its text in `locale` (falling back where missing); the default language without one. */
export async function readVersionIn(db: DbOrTx, model: Model, id: string, versionId: string, requested: string | undefined): Promise<EntryVersion> {
  const locale = await languageOf({ db }, requested)
  const version = await readVersion(db, model, keyOf(model, id), versionId)
  if (!locale) return version
  const { translations, ...rest } = version
  return inLanguage(model, rest, locale, translations)
}

export async function readVersion(db: DbOrTx, model: Model, key: Key, versionId: string): Promise<EntryVersion & { translations: Translations }> {
  const versionKey = normalizeUuid(versionId)
  if (!model.versions || !versionKey) throw notFound({ key: 'common.errors.versionNotFound' }, 'Version not found')
  const versions = model.versions.table
  const rows = await db.select().from(versions)
    .where(and(eq(column(versions, 'id'), versionKey), eq(column(versions, 'parent_id'), key))) as Row[]
  const version = rows[0]
  if (!version) throw notFound({ key: 'common.errors.versionNotFound' }, 'Version not found')
  const [[data], [translations], [main], author] = await Promise.all([
    loadData(db, model.versions, model.fields, rows),
    loadTranslations(db, model.versions, model.fields, rows),
    db.select({ publishedVersionId: column(model.main.table, 'published_version_id') }).from(model.main.table).where(eq(idColumn(model), key)) as Promise<{ publishedVersionId: string | null }[]>,
    teamMemberNames({ db }, [version.versionAuthorId as string | null])
  ])
  return {
    id: versionKey,
    entryId: String(key),
    note: (version.versionNote as string | null) ?? null,
    authorId: (version.versionAuthorId as string | null) ?? null,
    authorName: author.get(version.versionAuthorId as string) ?? null,
    createdAt: toIso(version.versionCreatedAt as Date),
    isPublished: main?.publishedVersionId === versionKey,
    data: data!,
    translations: translations!
  }
}

/**
 * What changed from the version `since` (another of the entry's; none: an empty entry) to the version `versionId`,
 * field by field (`diffEntryData`), both read in `locale`, the words of a json field's changes in that language (the
 * default one without it): the version history and AI changes. A field the actor's role hides is never among
 * them (decision 0010 point 18). Permission: read. NOT_FOUND unless both belong to the entry.
 */
export async function compareEntryVersions(ctx: ServiceContext, slug: string, id: string, versionId: string, options: { since?: string, locale?: string } = {}): Promise<FieldChange[]> {
  const model = resolveModel(slug)
  can(ctx, model, 'read')
  const [after, before, languages] = await Promise.all([
    readVersionIn(db(ctx), model, id, versionId, options.locale),
    options.since ? readVersionIn(db(ctx), model, id, options.since, options.locale) : null,
    readLanguages(ctx)
  ])
  const guard = fieldGuardOf(ctx, model)
  return diffEntryData(model.fields, withoutHidden(guard, before?.data ?? {}), withoutHidden(guard, after.data), options.locale ?? languages.default)
}
