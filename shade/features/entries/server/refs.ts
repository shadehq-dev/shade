import { registerMediaUsers, type MediaUser } from '../../references/server'
import { columnName, getCollection, listCollections, tableName } from '../shared'
import type { DbOrTx } from '../../../platform/db'
import type { FieldDescriptor } from '../../../fields'
import type { ValidationIssue } from '../../../platform/common'
import { eq, inArray, sql, type SQL } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import { fieldType } from '../../../fields'
import { MEDIA_TARGET, serverFieldType, type FoundReferences } from '../../../fields/server'
import { childTable, column, resolveModel, type Model, type Side } from './model'
import { mimeAccepted } from '../../media/shared'
import { entryLinks } from './outside'
import { media as mediaTable } from '../../media/server'

/*
 * References from entry data to media, other entries and pages: existence checks on save, the alt-text rule
 * on publish, and "who refers to this entry" before a delete. The database's foreign keys are the backstop;
 * these checks produce the user-facing errors (VALIDATION / CONFLICT with paths and titles).
 */

/** References found in entry data: media, other entries and pages, each with its dotted path. */
export type References = FoundReferences

export { findEntryLinks } from '../../../fields/blocks/server'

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

/** Ids of `ids` that exist in `table`. */
async function existing(db: DbOrTx, table: PgTable, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const id = column(table, 'id')
  const rows = await db.select({ id }).from(table).where(inArray(id, ids)) as { id: string }[]
  return new Set(rows.map(row => row.id))
}

/**
 * VALIDATION issues (paths prefixed `data.`) for media, entries and pages that do not exist, and for media of a kind
 * its field does not take (a PDF in an image field, an image in a PDF-only file field).
 */
export async function missingReferenceIssues(db: DbOrTx, refs: References): Promise<ValidationIssue[]> {
  const issues: ValidationIssue[] = []
  const ids = unique(refs.media.map(ref => ref.id))
  const media = new Map(ids.length
    ? (await db.select({ id: mediaTable.id, mime: mediaTable.mime }).from(mediaTable).where(inArray(mediaTable.id, ids))).map(row => [row.id, row.mime])
    : [])
  for (const ref of refs.media) {
    const mime = media.get(ref.id)
    if (mime === undefined) issues.push({ path: `data.${ref.path}`, message: 'This file no longer exists in the media library' })
    // The field decides the kind: the picker filters too, but the server does not trust it.
    else if (ref.accept && !mimeAccepted(mime, ref.accept)) {
      const path = `data.${ref.path}`
      issues.push(ref.accept.every(entry => entry.startsWith('image/'))
        ? { path, message: 'This file is not an image' }
        : { path, message: 'This type of file is not allowed here' })
    }
  }

  for (const slug of unique(refs.entries.map(ref => ref.collection))) {
    const target = resolveModel(slug)
    const wanted = refs.entries.filter(ref => ref.collection === slug)
    const found = await existing(db, target.main.table, unique(wanted.map(ref => ref.id)))
    for (const ref of wanted) if (!found.has(ref.id)) issues.push({ path: `data.${ref.path}`, message: `No ${target.config.labels.singular.toLowerCase()} with this id` })
  }

  // Links: to a collection whose entries have public addresses (`entryLinks().linkable`), and to an entry it has.
  for (const slug of unique(refs.links.map(ref => ref.collection))) {
    const wanted = refs.links.filter(ref => ref.collection === slug)
    if (!entryLinks().linkable(slug) || !getCollection(slug)) {
      for (const ref of wanted) issues.push({ path: `data.${ref.path}`, message: `Entries of "${slug}" have no address to link to` })
      continue
    }
    const found = await existing(db, resolveModel(slug).main.table, unique(wanted.map(ref => ref.id)))
    for (const ref of wanted) if (!found.has(ref.id)) issues.push({ path: `data.${ref.path}`, message: 'The linked page no longer exists' })
  }
  return issues
}

/** Publishing rule: every image needs alt text (and must still exist). Issues name the file. */
export async function altTextIssues(db: DbOrTx, refs: References): Promise<ValidationIssue[]> {
  const images = refs.media.filter(ref => ref.image)
  if (!images.length) return []
  const rows = await db
    .select({ id: mediaTable.id, filename: mediaTable.filename, alt: mediaTable.alt, mime: mediaTable.mime })
    .from(mediaTable)
    .where(inArray(mediaTable.id, unique(images.map(ref => ref.id))))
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

/**
 * Entries of every registered collection whose working copy or published version references media `id`
 * (image/file fields, `mediaId` inside block trees). Older history does not count.
 */
async function findMediaUsers(db: DbOrTx, id: string): Promise<MediaUser[]> {
  const users: MediaUser[] = []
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

/** An entry whose blocks include a block type of a plugin (decision 0007, turning a plugin off). */
export interface BlockUser {
  collection: string
  id: string
  title: string
  /** Where: the working copy, the published version, or both. */
  in: ('latest' | 'published')[]
}

/**
 * Entries whose block fields (top level or in groups) hold a block whose type starts with `typePrefix`
 * (`appointments.`), anywhere in the tree, in the working copy or the published version.
 */
export async function findBlockUsers(db: DbOrTx, typePrefix: string): Promise<BlockUser[]> {
  // A block is a component node naming its type (decision 0014); a value no migration converted (a plugin's table)
  // may still be an old block tree, with the type in `type`.
  const prefix = JSON.stringify(typePrefix)
  const path = `$.** ? (@.component starts with ${prefix} || @.type starts with ${prefix})`
  const users: BlockUser[] = []
  for (const config of listCollections()) {
    const columns = blockColumns(config.fields)
    if (!columns.length) continue
    const model = resolveModel(config.slug)
    const hits = new Map<string, Set<'latest' | 'published'>>()
    const add = (id: string, state: 'latest' | 'published') => hits.set(id, (hits.get(id) ?? new Set()).add(state))
    const matches = (table: PgTable) => sql.join(columns.map(name => sql`jsonb_path_exists(${column(table, name)}, ${path}::jsonpath)`), sql` or `)

    const latest = await db.select({ id: column(model.main.table, 'id') }).from(model.main.table).where(matches(model.main.table)) as { id: string | number }[]
    for (const row of latest) add(String(row.id), 'latest')
    if (model.versions) {
      const versions = await db.select({ id: column(model.versions.table, 'id') }).from(model.versions.table).where(matches(model.versions.table)) as { id: string }[]
      if (versions.length) {
        const published = await db.select({ id: column(model.main.table, 'id') }).from(model.main.table)
          .where(inArray(column(model.main.table, 'published_version_id'), versions.map(row => row.id))) as { id: string | number }[]
        for (const row of published) add(String(row.id), 'published')
      }
    }
    if (!hits.size) continue
    const titles = new Map<string, string>()
    if (!model.singleton && model.titleField) {
      const idColumn = column(model.main.table, 'id')
      const rows = await db.select({ id: idColumn, title: column(model.main.table, columnName(model.titleField)) }).from(model.main.table)
        .where(inArray(idColumn, [...hits.keys()])) as { id: string, title: string | null }[]
      for (const row of rows) titles.set(String(row.id), row.title || 'Untitled')
    }
    for (const [id, states] of hits) {
      users.push({
        collection: config.slug,
        id,
        title: model.singleton ? config.labels.singular : titles.get(id) ?? 'Untitled',
        in: (['latest', 'published'] as const).filter(state => states.has(state))
      })
    }
  }
  return users
}

/** Column names of the blocks fields stored on an entry's own table (top level and inside groups). */
function blockColumns(fields: readonly FieldDescriptor[], prefix: string[] = []): string[] {
  return fields.flatMap((field) => {
    const nested = fieldType(field).nested?.(field)
    if (nested?.table === 'same') return blockColumns(nested.fields, [...prefix, field.name])
    return field.kind === 'blocks' ? [columnName(...prefix, field.name)] : []
  })
}

// Media asks which entries use an item (decision 0004).
registerMediaUsers('entries', findMediaUsers)
