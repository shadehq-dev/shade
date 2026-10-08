import { columnName, listCollections, tableName } from '../shared'
import { tables, type DbOrTx } from '../../../platform/db'
import type { FieldDescriptor } from '../shared/fields'
import type { ValidationIssue } from '../../../platform/common'
import { eq, inArray, sql, type SQL } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import { findMediaReferences } from '../../media/server/media'
import { childTable, column, resolveModel, type Model, type Side } from './model'

/*
 * References from entry data to media, other entries and pages: existence checks on save, the alt-text rule
 * on publish, and "who refers to this entry" before a delete. The database's foreign keys are the backstop;
 * these checks produce the user-facing errors (VALIDATION / CONFLICT with paths and titles).
 */

export interface References {
  media: { id: string, path: string, image: boolean }[]
  entries: { collection: string, id: string, path: string }[]
  pages: { id: string, path: string }[]
}

/** Every `{ kind: 'page', pageId }` link anywhere in a JSON value (block trees), with its dotted location. */
export function findPageLinks(value: unknown, location = ''): { pageId: string, location: string }[] {
  const out: { pageId: string, location: string }[] = []
  const visit = (node: unknown, at: string) => {
    if (Array.isArray(node)) {
      node.forEach((item, index) => visit(item, at ? `${at}.${index}` : String(index)))
    } else if (node && typeof node === 'object') {
      const record = node as Record<string, unknown>
      if (record.kind === 'page' && typeof record.pageId === 'string') out.push({ pageId: record.pageId, location: at })
      for (const [key, child] of Object.entries(record)) visit(child, at ? `${at}.${key}` : key)
    }
  }
  visit(value, location)
  return out
}

/** References in validated entry data. Paths are relative to `data` (`author`, `items.0.link`, `content.2.props.image`). */
export function collectReferences(fields: readonly FieldDescriptor[], data: Record<string, unknown>, base = ''): References {
  const refs: References = { media: [], entries: [], pages: [] }
  const at = (name: string) => (base ? `${base}.${name}` : name)
  for (const field of fields) {
    const value = data[field.name]
    if (value === null || value === undefined) continue
    switch (field.kind) {
      case 'image':
      case 'file':
        refs.media.push({ id: (value as { mediaId: string }).mediaId, path: at(field.name), image: field.kind === 'image' })
        break
      case 'relation':
        for (const [index, id] of (field.many ? (value as string[]) : [value as string]).entries()) {
          refs.entries.push({ collection: field.to, id, path: field.many ? `${at(field.name)}.${index}` : at(field.name) })
        }
        break
      case 'link':
        if ((value as { kind: string }).kind === 'page') refs.pages.push({ id: (value as { pageId: string }).pageId, path: at(field.name) })
        break
      case 'blocks':
        for (const ref of findMediaReferences(value)) refs.media.push({ id: ref.mediaId, path: `${at(field.name)}.${ref.location}`, image: true })
        for (const link of findPageLinks(value)) refs.pages.push({ id: link.pageId, path: `${at(field.name)}.${link.location}` })
        break
      case 'group': {
        const nested = collectReferences(field.fields, value as Record<string, unknown>, at(field.name))
        refs.media.push(...nested.media)
        refs.entries.push(...nested.entries)
        refs.pages.push(...nested.pages)
        break
      }
      case 'repeater':
        for (const [index, item] of (value as Record<string, unknown>[]).entries()) {
          const nested = collectReferences(field.fields, item, `${at(field.name)}.${index}`)
          refs.media.push(...nested.media)
          refs.entries.push(...nested.entries)
          refs.pages.push(...nested.pages)
        }
        break
    }
  }
  return refs
}

const unique = <T>(values: T[]) => [...new Set(values)]

/** Ids of `ids` that exist in `table`. */
async function existing(db: DbOrTx, table: PgTable, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const id = column(table, 'id')
  const rows = await db.select({ id }).from(table).where(inArray(id, ids)) as { id: string }[]
  return new Set(rows.map(row => row.id))
}

/** VALIDATION issues (paths prefixed `data.`) for media, entries and pages that do not exist. */
export async function missingReferenceIssues(db: DbOrTx, refs: References): Promise<ValidationIssue[]> {
  const issues: ValidationIssue[] = []
  const media = await existing(db, tables.media, unique(refs.media.map(ref => ref.id)))
  for (const ref of refs.media) if (!media.has(ref.id)) issues.push({ path: `data.${ref.path}`, message: 'This file no longer exists in the media library' })

  for (const slug of unique(refs.entries.map(ref => ref.collection))) {
    const target = resolveModel(slug)
    const wanted = refs.entries.filter(ref => ref.collection === slug)
    const found = await existing(db, target.main.table, unique(wanted.map(ref => ref.id)))
    for (const ref of wanted) if (!found.has(ref.id)) issues.push({ path: `data.${ref.path}`, message: `No ${target.config.labels.singular.toLowerCase()} with this id` })
  }

  if (refs.pages.length) {
    const pages = await existing(db, resolveModel('pages').main.table, unique(refs.pages.map(ref => ref.id)))
    for (const ref of refs.pages) if (!pages.has(ref.id)) issues.push({ path: `data.${ref.path}`, message: 'The linked page no longer exists' })
  }
  return issues
}

/** Publishing rule: every image needs alt text (and must still exist). Issues name the file. */
export async function altTextIssues(db: DbOrTx, refs: References): Promise<ValidationIssue[]> {
  const images = refs.media.filter(ref => ref.image)
  if (!images.length) return []
  const rows = await db
    .select({ id: tables.media.id, filename: tables.media.filename, alt: tables.media.alt, mime: tables.media.mime })
    .from(tables.media)
    .where(inArray(tables.media.id, unique(images.map(ref => ref.id))))
  const byId = new Map(rows.map(row => [row.id, row]))
  const issues: ValidationIssue[] = []
  for (const ref of images) {
    const media = byId.get(ref.id)
    if (!media) issues.push({ path: `data.${ref.path}`, message: 'This image no longer exists in the media library' })
    else if (media.mime.startsWith('image/') && !media.alt.trim()) {
      issues.push({ path: `data.${ref.path}`, message: `Image "${media.filename}" needs alt text before publishing` })
    }
  }
  return issues
}

/** Pseudo target for `referrers`: columns that can hold a media id (image/file fields, block trees). */
const MEDIA = '#media'

/** A column that can point at an entry of the target collection, and the chain of tables up to its side's root. */
interface Referrer {
  side: Side
  /** Root table first, the table holding `column` last. */
  chain: PgTable[]
  column: string
  /** jsonb block trees, matched by text search on the id. */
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
      switch (field.kind) {
        case 'relation':
          if (field.to !== target) break
          if (field.many) out.push({ side, chain: [...chain, childTable(side, fieldPath)], column: `${tableName(field.to)}_id`, json: false, path: at })
          else out.push({ side, chain, column: `${name}_id`, json: false, path: at })
          break
        case 'image':
        case 'file':
          if (target === MEDIA) out.push({ side, chain, column: `${name}_id`, json: false, path: at })
          break
        case 'link':
          if (target === 'pages') out.push({ side, chain, column: `${name}_page_id`, json: false, path: at })
          break
        case 'blocks':
          if (target === 'pages' || target === MEDIA) out.push({ side, chain, column: name, json: true, path: at })
          break
        case 'group':
          visit(field.fields, chain, path, [...prefix, field.name])
          break
        case 'repeater':
          visit(field.fields, [...chain, childTable(side, fieldPath)], fieldPath, [])
          break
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
 * `targetSlug` — relations, page links and page links inside block trees. The entry itself is excluded.
 * Returns readable labels such as `Page "About us"` or `Navigation`, for a CONFLICT message.
 */
export async function findReferrers(db: DbOrTx, targetSlug: string, id: string): Promise<string[]> {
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
    if (!entryIds.size) continue
    if (model.singleton) {
      labels.push(config.labels.singular)
      continue
    }
    const title = model.titleField ? column(model.main.table, columnName(model.titleField)) : null
    const idColumn = column(model.main.table, 'id')
    const rows = await db.select({ id: idColumn, ...(title ? { title } : {}) }).from(model.main.table).where(inArray(idColumn, [...entryIds])) as { id: string, title?: string | null }[]
    for (const row of rows) labels.push(`${config.labels.singular} "${row.title || 'Untitled'}"`)
  }
  return labels
}

/** An entry that uses a media item, in its working copy (`latest`) and/or its published version. */
export interface MediaUser {
  collection: string
  id: string
  title: string
  in: ('latest' | 'published')[]
  /** Field paths holding the reference. */
  locations: string[]
}

/**
 * Entries of every registered collection whose working copy or published version references media `id`
 * (image/file fields, `mediaId` inside block trees). Older history does not count.
 */
export async function findMediaUsers(db: DbOrTx, id: string): Promise<MediaUser[]> {
  const users: MediaUser[] = []
  for (const config of listCollections()) {
    const model = resolveModel(config.slug)
    const hits = new Map<string, { in: Set<'latest' | 'published'>, locations: Set<string> }>()
    for (const side of [model.main, model.versions].filter((s): s is Side => s !== null)) {
      for (const referrer of referrers(model, side, MEDIA)) {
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
    const titles = new Map<string, string>()
    if (!model.singleton && model.titleField) {
      const title = column(model.main.table, columnName(model.titleField))
      const idColumn = column(model.main.table, 'id')
      const rows = await db.select({ id: idColumn, title }).from(model.main.table).where(inArray(idColumn, [...hits.keys()])) as { id: string, title: string | null }[]
      for (const row of rows) titles.set(String(row.id), row.title || 'Untitled')
    }
    for (const [entryId, hit] of hits) {
      users.push({
        collection: config.slug,
        id: entryId,
        title: model.singleton ? config.labels.singular : titles.get(entryId) ?? 'Untitled',
        in: (['latest', 'published'] as const).filter(state => hit.in.has(state)),
        locations: [...hit.locations]
      })
    }
  }
  return users
}

/** Title of an entry for audit summaries and messages. */
export function titleOf(model: Model, data: Record<string, unknown>): string {
  const value = model.titleField ? data[model.titleField] : null
  return typeof value === 'string' && value.trim() ? value : model.singleton ? model.config.labels.singular : 'Untitled'
}
