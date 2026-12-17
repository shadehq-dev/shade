import { registerMediaUsers, referrersOf, writeReferences, type MediaUser, type ReferenceInput } from '../../../../kernel/references/index.ts'
import { columnName, getCollection, listCollections, tableName } from '../shared/index.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import type { FieldDescriptor } from '../../fields/index.ts'
import type { ValidationIssue } from '../../../../kernel/common.ts'
import { and, asc, eq, gt, inArray, sql, type SQL } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import { fieldType } from '../../fields/index.ts'
import { MEDIA_TARGET, serverFieldType, type FoundReferences } from '../../fields/server/index.ts'
import { childTable, column, resolveModel, type Model, type Side } from './model.ts'
import { idColumn, trashedIds } from './entry-rows.ts'
import { mimeAccepted } from '../../../../modules/media/media/shared/index.ts'
import { entryLinks } from './outside.ts'
import { mediaBriefsOf } from '../../../../modules/media/media/server/index.ts'
import { loadData } from './mapping.ts'
import { registerDataMigration } from '../../../../kernel/upgrades/data-migrations.ts'
import { db as contentDb, own } from './data.ts'

/*
 * References from entry data to media, other entries and pages: existence checks on save, the alt-text rule
 * on publish, and "who refers to this entry" before a delete. The database's foreign keys are the backstop;
 * these checks produce the account-facing errors (VALIDATION / CONFLICT with paths and titles).
 *
 * Who refers to something is answered from the kernel's references index (RS5f, amending decision 0008 point 9):
 * every write stores its references in its own transaction (`writeReferences` below, called from `writeEntry`),
 * and `findReferrers`/`findMediaUsers` read the index instead of scanning every collection. The scans stay
 * (`scanReferrers`, `scanMediaUsers`) for the one-time data migration that fills the index and for the test that
 * the index matches a full scan.
 */

/** References found in entry data: media, other entries and pages, each with its dotted path. */
export type References = FoundReferences

export { findEntryLinks } from '../../fields/index.ts'

/** References in validated entry data. Paths are relative to `data` (`author`, `items.0.link`, `content.2.props.image`). */
export function collectReferences(fields: readonly FieldDescriptor[], data: Record<string, unknown>, base = ''): References {
  const refs: References = { media: [], entries: [], links: [] }
  const at = (name: string) => (base ? `${base}.${name}` : name)
  for (const field of fields) {
    const value = data[field.name]
    if (value === null || value === undefined) continue
    const nested = fieldType(field).nested?.(field)
    const found = !nested
      ? [serverFieldType(field).references ? collect(field, value, at(field.name)) : null]
      : nested.table === 'same'
        ? [collectReferences(nested.fields, value as Record<string, unknown>, at(field.name))]
        : (value as Record<string, unknown>[]).map((item, index) => collectReferences(nested.fields, item, `${at(field.name)}.${index}`))
    for (const nestedRefs of found) {
      if (!nestedRefs) continue
      refs.media.push(...nestedRefs.media)
      refs.entries.push(...nestedRefs.entries)
      refs.links.push(...nestedRefs.links)
    }
  }
  return refs
}

/** The references one field type reports for its value. */
function collect(field: FieldDescriptor, value: unknown, path: string): References {
  const refs: References = { media: [], entries: [], links: [] }
  serverFieldType(field).references!(field, value, path, refs)
  return refs
}

/**
 * The references in validated entry data as index rows: one per (field path, referred entity, referred id), the
 * field path being the field's own dotted path (`seo.image`, `items.link`, `content`) — the path the scans report.
 * Media items are referred to as the media target; relations and links as the collection they name.
 */
export function collectReferenceRows(fields: readonly FieldDescriptor[], data: Record<string, unknown>, base = ''): ReferenceInput[] {
  const rows: ReferenceInput[] = []
  const at = (name: string) => (base ? `${base}.${name}` : name)
  for (const field of fields) {
    const value = data[field.name]
    if (value === null || value === undefined) continue
    const nested = fieldType(field).nested?.(field)
    if (!nested) {
      if (!serverFieldType(field).references) continue
      const found = collect(field, value, at(field.name))
      const path = at(field.name)
      for (const ref of found.media) rows.push({ fieldPath: path, toEntity: MEDIA_TARGET, toId: ref.id })
      for (const ref of found.entries) rows.push({ fieldPath: path, toEntity: ref.collection, toId: ref.id })
      for (const ref of found.links) rows.push({ fieldPath: path, toEntity: ref.collection, toId: ref.id })
    } else if (nested.table === 'same') {
      rows.push(...collectReferenceRows(nested.fields, value as Record<string, unknown>, at(field.name)))
    } else {
      // A list's items share the field's path, as the scans report it.
      for (const item of value as Record<string, unknown>[]) rows.push(...collectReferenceRows(nested.fields, item, at(field.name)))
    }
  }
  return rows
}

/** Stores an entry's references in the index, in the write's transaction: `state` is the copy written. */
export async function writeEntryReferences(tx: DbOrTx, slug: string, id: string, state: 'latest' | 'published', fields: readonly FieldDescriptor[], data: Record<string, unknown>): Promise<void> {
  await writeReferences(tx, { entity: slug, id }, state, collectReferenceRows(fields, data))
}

const unique = <T>(values: T[]) => [...new Set(values)]

/**
 * Ids of `ids` that are entries of `model` outside the trash. In a save's transaction the entries found are held (`FOR
 * KEY SHARE`, as media's `mediaBriefsOf`) until it commits: a delete or a trash under way is waited for and then found
 * gone (the trash is read after the lock), and a later one waits and then sees the new link.
 */
async function existing(db: DbOrTx, model: Model, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const id = column(model.main.table, 'id')
  const rows = await db.select({ id }).from(model.main.table).where(inArray(id, ids)).for('key share') as { id: string }[]
  const trashed = await trashedIds(db, model.slug, rows.map(row => String(row.id)))
  return new Set(rows.map(row => row.id).filter(found => !trashed.has(String(found))))
}

/**
 * VALIDATION issues (paths prefixed `data.`) for media, entries and pages that do not exist, and for media of a kind
 * its field does not take (a PDF in an image field, an image in a PDF-only file field).
 */
export async function missingReferenceIssues(db: DbOrTx, refs: References): Promise<ValidationIssue[]> {
  const issues: ValidationIssue[] = []
  const ids = unique(refs.media.map(ref => ref.id))
  const media = await mediaBriefsOf({ db }, ids)
  for (const ref of refs.media) {
    const mime = media.get(ref.id)?.mime
    if (mime === undefined) issues.push({ path: `data.${ref.path}`, message: 'This file no longer exists in the media library', key: 'entries.errors.fileGone' })
    // The field decides the kind: the picker filters too, but the server does not trust it.
    else if (ref.accept && !mimeAccepted(mime, ref.accept)) {
      const path = `data.${ref.path}`
      issues.push(ref.accept.every(entry => entry.startsWith('image/'))
        ? { path, message: 'This file is not an image', key: 'entries.errors.notAnImage' }
        : { path, message: 'This type of file is not allowed here', key: 'entries.errors.fileTypeNotAllowed' })
    }
  }

  for (const slug of unique(refs.entries.map(ref => ref.collection))) {
    const target = resolveModel(slug)
    const wanted = refs.entries.filter(ref => ref.collection === slug)
    const found = await existing(db, target, unique(wanted.map(ref => ref.id)))
    for (const ref of wanted) if (!found.has(ref.id)) issues.push({ path: `data.${ref.path}`, message: `No ${target.config.labels.singular.toLowerCase()} with this id` })
  }

  // Links: to a collection whose entries have public addresses (`entryLinks().linkable`), and to an entry it has.
  for (const slug of unique(refs.links.map(ref => ref.collection))) {
    const wanted = refs.links.filter(ref => ref.collection === slug)
    if (!entryLinks().linkable(slug) || !getCollection(slug)) {
      for (const ref of wanted) issues.push({ path: `data.${ref.path}`, message: `Entries of "${slug}" have no address to link to` })
      continue
    }
    const found = await existing(db, resolveModel(slug), unique(wanted.map(ref => ref.id)))
    for (const ref of wanted) if (!found.has(ref.id)) issues.push({ path: `data.${ref.path}`, message: 'The linked page no longer exists', key: 'entries.errors.linkGone' })
  }
  return issues
}

/** Pseudo target for `referrer`: columns that can hold a media id (image/file fields, trees). */

/** A column that can point at an entry of the target collection, and the chain of tables up to its side's root. */
interface Referrer {
  side: Side
  /** Root table first, the table holding `column` last. */
  chain: PgTable[]
  column: string
  /** jsonb trees, matched by text search on the id. */
  json: boolean
  /** Dotted field path for messages (`seo.image`, `gallery.image`, `content`). */
  path: string
}

function referrers(model: Model, side: Side, target: string): Referrer[] {
  const out: Referrer[] = []
  const visit = (fields: readonly FieldDescriptor[], chain: PgTable[], path: string[], prefix: string[]) => {
    for (const field of fields) {
      const name = columnName(...prefix, field.name)
      const fieldPath = [...path, ...prefix, field.name]
      const at = fieldPath.join('.')
      const type = fieldType(field)
      const nested = type.nested?.(field)
      if (nested?.table === 'same') {
        visit(nested.fields, chain, path, [...prefix, field.name])
      } else if (nested) {
        visit(nested.fields, [...chain, childTable(side, fieldPath)], fieldPath, [])
      } else if (type.joins?.(field) === target) {
        out.push({ side, chain: [...chain, childTable(side, fieldPath)], column: `${tableName(target)}_id`, json: false, path: at })
      } else {
        const found = serverFieldType(field).referrer?.(field, target)
        if (found) out.push({ side, chain, column: found.suffix ? `${name}_${found.suffix}` : name, json: !!found.json, path: at })
      }
    }
  }
  visit(model.fields, [side.table], [], [])
  return out
}

/** Root-table ids (entry ids on the main side, version ids on the versions side) of rows matching `condition`. */
async function rootIds(db: DbOrTx, referrer: Referrer, condition: SQL): Promise<string[]> {
  const holder = referrer.chain[referrer.chain.length - 1]!
  const key = referrer.chain.length === 1 ? 'id' : 'parent_id'
  let ids = (await db.select({ id: column(holder, key) }).from(holder).where(condition) as { id: string | number }[]).map(row => String(row.id))
  for (let level = referrer.chain.length - 2; level >= 1 && ids.length; level--) {
    const table = referrer.chain[level]!
    const rows = await db.select({ id: column(table, 'parent_id') }).from(table).where(inArray(column(table, 'id'), ids)) as { id: string }[]
    ids = rows.map(row => String(row.id))
  }
  return unique(ids)
}

/**
 * The full scan behind `findReferrers`: entries (working copies and published versions) of any registered collection
 * that refer to entry `id` of `targetSlug` — relations, page links and page links inside trees. The entry itself is
 * excluded, and so are entries in the trash unless `trashed`. Kept for the data migration that fills the references
 * index and for the test that the index matches the scan; the services read the index (`findReferrers`).
 */
export async function scanReferrers(db: DbOrTx, targetSlug: string, id: string, options: { trashed?: boolean } = {}): Promise<string[]> {
  const labels: string[] = []
  for (const config of listCollections()) {
    const model = resolveModel(config.slug)
    const entryIds = new Set<string>()
    for (const side of [model.main, model.versions].filter((s): s is Side => s !== null)) {
      for (const referrer of referrers(model, side, targetSlug)) {
        const holder = referrer.chain[referrer.chain.length - 1]!
        const target = column(holder, referrer.column)
        const condition = referrer.json ? sql`${target}::text like ${`%"${id}"%`}` : eq(target, id)
        let ids = await rootIds(db, referrer, condition)
        if (side.kind === 'versions' && ids.length) {
          // Only the published snapshot counts: older history never blocks a delete.
          const publishedVersion = column(model.main.table, 'published_version_id')
          const rows = await db.select({ id: column(model.main.table, 'id') }).from(model.main.table).where(inArray(publishedVersion, ids)) as { id: string | number }[]
          ids = rows.map(row => String(row.id))
        }
        for (const entryId of ids) if (!(config.slug === targetSlug && entryId === id)) entryIds.add(entryId)
      }
    }
    const trashed = model.singleton ? new Set<string>() : await trashedIds(db, config.slug, [...entryIds])
    if (!options.trashed) for (const trashedId of trashed) entryIds.delete(trashedId)
    if (!entryIds.size) continue
    if (model.singleton) {
      labels.push(config.labels.singular)
      continue
    }
    const title = model.titleField ? column(model.main.table, columnName(model.titleField)) : null
    const idColumn = column(model.main.table, 'id')
    const rows = await db.select({ id: idColumn, ...(title ? { title } : {}) }).from(model.main.table).where(inArray(idColumn, [...entryIds])) as { id: string, title?: string | null }[]
    for (const row of rows) labels.push(`${config.labels.singular} "${row.title || 'Untitled'}"${trashed.has(String(row.id)) ? ' (in the trash)' : ''}`)
  }
  return labels
}

/**
 * Entries (working copies and published versions) of any registered collection that refer to entry `id` of
 * `targetSlug`, read from the references index: relations, page links and links inside json fields, in working copies
 * or published versions. The entry itself is excluded, and so are entries in the trash unless `trashed` (deleting
 * forever: their rows still hold the reference), named "(in the trash)". Returns readable labels such as
 * `Page "About us"` or `Navigation`, for a CONFLICT message.
 */
export async function findReferrers(db: DbOrTx, targetSlug: string, id: string, options: { trashed?: boolean } = {}): Promise<string[]> {
  const rows = await referrersOf(db, targetSlug, id)
  const hits = new Map<string, Set<string>>()
  for (const row of rows) {
    if (row.fromEntity === targetSlug && row.fromId === id) continue
    const ids = hits.get(row.fromEntity) ?? new Set<string>()
    ids.add(row.fromId)
    hits.set(row.fromEntity, ids)
  }
  const labels: string[] = []
  for (const config of listCollections()) {
    const entryIds = hits.get(config.slug)
    if (!entryIds?.size) continue
    const model = resolveModel(config.slug)
    const trashed = model.singleton ? new Set<string>() : await trashedIds(db, config.slug, [...entryIds])
    if (!options.trashed) for (const trashedId of trashed) entryIds.delete(trashedId)
    if (!entryIds.size) continue
    if (model.singleton) {
      labels.push(config.labels.singular)
      continue
    }
    const title = model.titleField ? column(model.main.table, columnName(model.titleField)) : null
    const idCol = column(model.main.table, 'id')
    const rows = await db.select({ id: idCol, ...(title ? { title } : {}) }).from(model.main.table).where(inArray(idCol, [...entryIds])) as { id: string, title?: string | null }[]
    for (const row of rows) labels.push(`${config.labels.singular} "${row.title || 'Untitled'}"${trashed.has(String(row.id)) ? ' (in the trash)' : ''}`)
  }
  return labels
}

/** An entry that uses a media item, in its working copy (`latest`) and/or its published version. */

/**
 * The full scan behind `findMediaUsers`: entries of every registered collection whose working copy or published
 * version references media `id` (image/file fields, `mediaId` inside trees). Older history does not count. Kept for
 * the data migration that fills the references index and for the test that the index matches the scan.
 */
export async function scanMediaUsers(db: DbOrTx, id: string): Promise<MediaUser[]> {
  const accounts: MediaUser[] = []
  for (const config of listCollections()) {
    const model = resolveModel(config.slug)
    const hits = new Map<string, { in: Set<'latest' | 'published'>, locations: Set<string> }>()
    for (const side of [model.main, model.versions].filter((s): s is Side => s !== null)) {
      for (const referrer of referrers(model, side, MEDIA_TARGET)) {
        const holder = referrer.chain[referrer.chain.length - 1]!
        const target = column(holder, referrer.column)
        const condition = referrer.json ? sql`${target}::text like ${`%"${id}"%`}` : eq(target, id)
        let ids = await rootIds(db, referrer, condition)
        if (side.kind === 'versions' && ids.length) {
          const publishedVersion = column(model.main.table, 'published_version_id')
          const rows = await db.select({ id: column(model.main.table, 'id') }).from(model.main.table).where(inArray(publishedVersion, ids)) as { id: string | number }[]
          ids = rows.map(row => String(row.id))
        }
        for (const entryId of ids) {
          const hit = hits.get(entryId) ?? { in: new Set(), locations: new Set() }
          hit.in.add(side.kind === 'main' ? 'latest' : 'published')
          hit.locations.add(referrer.path)
          hits.set(entryId, hit)
        }
      }
    }
    if (!hits.size) continue
    const trashed = model.singleton ? new Set<string>() : await trashedIds(db, config.slug, [...hits.keys()])
    const titles = new Map<string, string>()
    if (!model.singleton && model.titleField) {
      const title = column(model.main.table, columnName(model.titleField))
      const idColumn = column(model.main.table, 'id')
      const rows = await db.select({ id: idColumn, title }).from(model.main.table).where(inArray(idColumn, [...hits.keys()])) as { id: string, title: string | null }[]
      for (const row of rows) titles.set(String(row.id), row.title || 'Untitled')
    }
    for (const [entryId, hit] of hits) {
      accounts.push({
        collection: config.slug,
        id: entryId,
        title: model.singleton ? config.labels.singular : titles.get(entryId) ?? 'Untitled',
        in: (['latest', 'published'] as const).filter(state => hit.in.has(state)),
        locations: [...hit.locations],
        ...(trashed.has(entryId) ? { trashed: true } : {})
      })
    }
  }
  return accounts
}

/**
 * Entries of every registered collection whose working copy or published version references media `id`, read from
 * the references index (image/file fields, `mediaId` inside json fields). Older history does not count.
 */
async function findMediaUsers(db: DbOrTx, id: string): Promise<MediaUser[]> {
  const rows = await referrersOf(db, MEDIA_TARGET, id)
  const hits = new Map<string, Map<string, { in: Set<'latest' | 'published'>, locations: Set<string> }>>()
  for (const row of rows) {
    const perEntry = hits.get(row.fromEntity) ?? new Map<string, { in: Set<'latest' | 'published'>, locations: Set<string> }>()
    const hit = perEntry.get(row.fromId) ?? { in: new Set(), locations: new Set() }
    hit.in.add(row.state)
    hit.locations.add(row.fieldPath)
    perEntry.set(row.fromId, hit)
    hits.set(row.fromEntity, perEntry)
  }
  const accounts: MediaUser[] = []
  for (const config of listCollections()) {
    const perEntry = hits.get(config.slug)
    if (!perEntry?.size) continue
    const model = resolveModel(config.slug)
    const trashed = model.singleton ? new Set<string>() : await trashedIds(db, config.slug, [...perEntry.keys()])
    const titles = new Map<string, string>()
    if (!model.singleton && model.titleField) {
      const title = column(model.main.table, columnName(model.titleField))
      const idColumn = column(model.main.table, 'id')
      const titleRows = await db.select({ id: idColumn, title }).from(model.main.table).where(inArray(idColumn, [...perEntry.keys()])) as { id: string, title: string | null }[]
      for (const row of titleRows) titles.set(String(row.id), row.title || 'Untitled')
    }
    for (const [entryId, hit] of perEntry) {
      accounts.push({
        collection: config.slug,
        id: entryId,
        title: model.singleton ? config.labels.singular : titles.get(entryId) ?? 'Untitled',
        in: (['latest', 'published'] as const).filter(state => hit.in.has(state)),
        locations: [...hit.locations],
        ...(trashed.has(entryId) ? { trashed: true } : {})
      })
    }
  }
  return accounts
}

// Media asks which entries use an item (decision 0003): the entries answer from the references index.
registerMediaUsers('entries', own(findMediaUsers))

// ─── the data migration that fills the index ────────────────────────────────────────────────────────────

/** How many entries one batch of the index's data migration writes. */
const INDEX_BATCH = 200

/**
 * Fills the references index once (RS5f): every collection's entries, their working copy's references (`latest`)
 * and, where one is published, the published version's (`published`), scanned the old way. A batch at a time, the
 * cursor naming the collection and the last entry id it did.
 */
registerDataMigration('references-index', {
  version: 1,
  pauseMs: 200,
  run: async (ctx, { cursor, signal }) => {
    const tx = contentDb(ctx)
    const at = (cursor ?? {}) as { collection?: string, lastId?: string }
    const slugs = listCollections().map(config => config.slug).sort()
    let index = at.collection ? slugs.indexOf(at.collection) : 0
    if (index < 0) index = slugs.length
    let processed = 0
    let last: { collection: string | null, lastId: string | null } = { collection: at.collection ?? null, lastId: at.lastId ?? null }
    for (; index < slugs.length && processed < INDEX_BATCH; index++) {
      const slug = slugs[index]!
      const model = resolveModel(slug)
      const id = idColumn(model)
      const wanted = INDEX_BATCH - processed
      const rows = await tx.select().from(model.main.table)
        .where(last.collection === slug && last.lastId ? gt(id, last.lastId as never) : undefined)
        .orderBy(asc(id)).limit(wanted) as Record<string, unknown>[]
      for (const row of rows) {
        signal.throwIfAborted()
        const key = String(row.id)
        const [data] = await loadData(tx, model.main, model.fields, [row as never])
        await writeReferences(tx, { entity: slug, id: key }, 'latest', collectReferenceRows(model.fields, data!))
        const publishedVersionId = row.publishedVersionId as string | null
        if (publishedVersionId && model.versions) {
          const versionRows = await tx.select().from(model.versions.table)
            .where(and(eq(column(model.versions.table, 'id'), publishedVersionId), eq(column(model.versions.table, 'parent_id'), key as never))) as Record<string, unknown>[]
          if (versionRows[0]) {
            const [snapshot] = await loadData(tx, model.versions, model.fields, [versionRows[0] as never])
            await writeReferences(tx, { entity: slug, id: key }, 'published', collectReferenceRows(model.fields, snapshot!))
          }
        }
        last = { collection: slug, lastId: key }
        processed++
      }
      if (rows.length < wanted) continue
      break
    }
    const done = index >= slugs.length
    return { cursor: done ? null : last, done, processed }
  }
})
