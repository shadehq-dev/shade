import { and, asc, eq, gt } from 'drizzle-orm'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import type { Vault } from '../../../../kernel/vault.ts'
import type { FieldDescriptor } from '../../fields/index.ts'
import { fieldType, isTranslatable } from '../../fields/index.ts'
import {
  clearPersonalData,
  writePersonalData,
  personalDataHash,
  type PersonalDataInput,
  type PersonalDataRow,
  type PersonalDataState
} from '../../../../kernel/personal-data/index.ts'
import { registerDataMigration } from '../../../../kernel/upgrades/data-migrations.ts'
import { column, resolveModel } from './model.ts'
import { idColumn } from './entry-rows.ts'
import { listCollections } from '../shared/index.ts'
import { loadData } from './mapping.ts'
import { db as contentDb } from './data.ts'

/*
 * The personal values of entry data, and the personal-data index (RS5g) they feed: every field marked `personal`
 * (address, name, phone, free text) is indexed as a keyed hash of its normalised value — never in clear — in the
 * write's own transaction (`writeEntryPersonalData`, called from `writeEntry` and the publish), so privacy's
 * look-up and erasure find what SHADE keeps of one value with one lookup instead of a scan of every collection.
 * The scan stays (`scanPersonalRows`) for the one-time data migration that fills the index and for the test that
 * the index matches a full scan.
 */

/**
 * The personal values in validated entry data: one per field marked `personal` holding a text, each with its
 * dotted path (`seo.contact`, `items.label`, `name`). A translatable field's every language's text is one row each;
 * a repeater's items share the field's path, as the references' paths report it.
 */
export function collectPersonalRows(fields: readonly FieldDescriptor[], data: Record<string, unknown>, base = ''): PersonalDataInput[] {
  const rows: PersonalDataInput[] = []
  const at = (name: string) => (base ? `${base}.${name}` : name)
  for (const field of fields) {
    const value = data[field.name]
    if (value === null || value === undefined) continue
    const nested = fieldType(field).nested?.(field)
    if (nested) {
      if (nested.table === 'same') rows.push(...collectPersonalRows(nested.fields, value as Record<string, unknown>, at(field.name)))
      else for (const item of value as Record<string, unknown>[]) rows.push(...collectPersonalRows(nested.fields, item, at(field.name)))
      continue
    }
    if (!field.personal) continue
    const path = at(field.name)
    if (isTranslatable(field) && typeof value === 'object') {
      for (const perLocale of Object.values(value as Record<string, unknown>)) {
        if (typeof perLocale === 'string' && perLocale) rows.push({ fieldPath: path, kind: field.personal, value: perLocale })
      }
    } else if (typeof value === 'string' && value) {
      rows.push({ fieldPath: path, kind: field.personal, value })
    }
  }
  return rows
}

/** Stores an entry's personal values in the index, in the write's transaction: `state` is the copy written. */
export async function writeEntryPersonalData(tx: DbOrTx, vault: Vault | undefined, slug: string, id: string, state: PersonalDataState, fields: readonly FieldDescriptor[], data: Record<string, unknown>): Promise<void> {
  await writePersonalData(tx, vault, { entity: slug, id }, state, collectPersonalRows(fields, data))
}

/**
 * Sets to nothing every personal value of `data` whose hash `match` accepts, in place: the erase of a person's
 * data in entries (RS5g) scrubs the located values, and the write that follows leaves no stale row. A required
 * field's text goes to empty rather than null, so the scrubbed data still passes the field's schema. Returns how
 * many values it scrubbed.
 */
export function scrubPersonalValues(fields: readonly FieldDescriptor[], data: Record<string, unknown>, match: (kind: PersonalDataInput['kind'], value: string) => boolean, base = ''): number {
  let scrubbed = 0
  const at = (name: string) => (base ? `${base}.${name}` : name)
  for (const field of fields) {
    const value = data[field.name]
    if (value === null || value === undefined) continue
    const nested = fieldType(field).nested?.(field)
    if (nested) {
      if (nested.table === 'same') scrubbed += scrubPersonalValues(nested.fields, value as Record<string, unknown>, match, at(field.name))
      else for (const item of value as Record<string, unknown>[]) scrubbed += scrubPersonalValues(nested.fields, item, match, at(field.name))
      continue
    }
    if (!field.personal) continue
    if (isTranslatable(field) && typeof value === 'object') {
      for (const [locale, perLocale] of Object.entries(value as Record<string, unknown>)) {
        if (typeof perLocale === 'string' && match(field.personal, perLocale)) {
          (value as Record<string, unknown>)[locale] = null
          scrubbed++
        }
      }
    } else if (typeof value === 'string' && match(field.personal, value)) {
      data[field.name] = (field as { required?: boolean }).required ? '' : null
      scrubbed++
    }
  }
  return scrubbed
}

/** Whether `data` holds a personal value whose hash `match` accepts. */
export function holdsPersonalValue(fields: readonly FieldDescriptor[], data: Record<string, unknown>, match: (kind: PersonalDataInput['kind'], value: string) => boolean): boolean {
  return collectPersonalRows(fields, data).some(row => match(row.kind, row.value))
}

/**
 * The full scan behind the index: every collection's entries, their working copy's personal values (`latest`)
 * and, where one is published, the published version's (`published`). With `hash`, only the rows whose value
 * hashes to it — what the index answers for one value, for the test that the two agree.
 */
export async function scanPersonalRows(handle: DbOrTx, vault: Vault, hash?: string): Promise<PersonalDataRow[]> {
  const tx = contentDb({ db: handle })
  const rows: PersonalDataRow[] = []
  for (const config of listCollections()) {
    const model = resolveModel(config.slug)
    const id = idColumn(model)
    const all = await tx.select().from(model.main.table).orderBy(asc(id)) as Record<string, unknown>[]
    for (const row of all) {
      const key = String(row.id)
      const [data] = await loadData(tx, model.main, model.fields, [row as never])
      for (const input of collectPersonalRows(model.fields, data!)) {
        const valueHash = personalDataHash(vault, input.kind, input.value)
        if (hash && valueHash !== hash) continue
        rows.push({ hash: valueHash, kind: input.kind, entity: model.slug, id: key, state: 'latest', fieldPath: input.fieldPath })
      }
      const publishedVersionId = row.publishedVersionId as string | null
      if (publishedVersionId && model.versions) {
        const versionRows = await tx.select().from(model.versions.table)
          .where(and(eq(column(model.versions.table, 'id'), publishedVersionId), eq(column(model.versions.table, 'parent_id'), key as never))) as Record<string, unknown>[]
        if (versionRows[0]) {
          const [snapshot] = await loadData(tx, model.versions, model.fields, [versionRows[0] as never])
          for (const input of collectPersonalRows(model.fields, snapshot!)) {
            const valueHash = personalDataHash(vault, input.kind, input.value)
            if (hash && valueHash !== hash) continue
            rows.push({ hash: valueHash, kind: input.kind, entity: model.slug, id: key, state: 'published', fieldPath: input.fieldPath })
          }
        }
      }
    }
  }
  return rows
}

// ─── the data migration that fills the index ────────────────────────────────────────────────────────────

/** How many entries one batch of the index's data migration writes. */
const INDEX_BATCH = 200

/**
 * Fills the personal-data index once (RS5g): every collection's entries, their working copy's personal values
 * (`latest`) and, where one is published, the published version's (`published`), scanned the old way. A batch at a
 * time, the cursor naming the collection and the last entry id it did. The first batch of a run clears the index,
 * so a run after `rotate-secrets` (whose hashes the new instance secret keys differently) rebuilds it whole.
 */
registerDataMigration('personal-data-index', {
  version: 1,
  pauseMs: 200,
  run: async (ctx, { cursor, signal }) => {
    const tx = contentDb(ctx)
    const at = (cursor ?? {}) as { collection?: string, lastId?: string }
    if (!cursor) await clearPersonalData(tx)
    const slugs = listCollections().map(config => config.slug).sort()
    let index = at.collection ? slugs.indexOf(at.collection) : 0
    if (index < 0) index = slugs.length
    let processed = 0
    let last: { collection: string | null, lastId: string | null } = { collection: at.collection ?? null, lastId: at.lastId ?? null }
    const vault = ctx.vault
    if (!vault) throw new Error('The personal-data-index data migration needs the vault (its hashes are keyed with the instance secret)')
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
        await writeEntryPersonalData(tx, vault, slug, key, 'latest', model.fields, data!)
        const publishedVersionId = row.publishedVersionId as string | null
        if (publishedVersionId && model.versions) {
          const versionRows = await tx.select().from(model.versions.table)
            .where(and(eq(column(model.versions.table, 'id'), publishedVersionId), eq(column(model.versions.table, 'parent_id'), key as never))) as Record<string, unknown>[]
          if (versionRows[0]) {
            const [snapshot] = await loadData(tx, model.versions, model.fields, [versionRows[0] as never])
            await writeEntryPersonalData(tx, vault, slug, key, 'published', model.fields, snapshot!)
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
