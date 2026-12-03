import { registerMediaUsers, type MediaUser } from '../../references/server/index.ts'
import { columnName, getCollection, listCollections, tableName } from '../shared/index.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import type { FieldDescriptor } from '../../../fields/index.ts'
import type { ValidationIssue } from '../../../kernel/common.ts'
import { eq, inArray, sql, type SQL } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import { fieldType } from '../../../fields/index.ts'
import { MEDIA_TARGET, serverFieldType, type FoundReferences } from '../../../fields/server/index.ts'
import { childTable, column, resolveModel, type Model, type Side } from './model.ts'
import { trashedIds } from './entry-rows.ts'
import { mimeAccepted } from '../../media/shared/index.ts'
import { entryLinks } from './outside.ts'
import { mediaBriefsOf } from '../../media/server/index.ts'
import { own } from './data.ts'

/*
 * References from entry data to media, other entries and pages: existence checks on save, the alt-text rule
 * on publish, and "who refers to this entry" before a delete. The database's foreign keys are the backstop;
 * these checks produce the account-facing errors (VALIDATION / CONFLICT with paths and titles).
 */

/** References found in entry data: media, other entries and pages, each with its dotted path. */
export type References = FoundReferences

export { findEntryLinks } from '../../../fields/index.ts'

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

/** Pseudo target for `referrers`: columns that can hold a media id (image/file fields, trees). */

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
 * Entries (working copies and published versions) of any registered collection that refer to entry `id` of
 * `targetSlug` — relations, page links and page links inside trees. The entry itself is excluded, and so are entries
 * in the trash unless `trashed` (deleting forever: their rows still hold the reference), named "(in the trash)".
 * Returns readable labels such as `Page "About us"` or `Navigation`, for a CONFLICT message.
 */
export async function findReferrers(db: DbOrTx, targetSlug: string, id: string, options: { trashed?: boolean } = {}): Promise<string[]> {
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

/** An entry that uses a media item, in its working copy (`latest`) and/or its published version. */

/**
 * Entries of every registered collection whose working copy or published version references media `id`
 * (image/file fields, `mediaId` inside trees). Older history does not count.
 */
async function findMediaUsers(db: DbOrTx, id: string): Promise<MediaUser[]> {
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

// Media asks which entries use an item (decision 0003).
registerMediaUsers('entries', own(findMediaUsers))
