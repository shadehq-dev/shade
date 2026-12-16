import { and, eq, inArray } from 'drizzle-orm'

import type { DbOrTx } from '../db/index.ts'
import type { PersonalDataKind } from '../entities/define.ts'
import { createRegistry } from '../registry.ts'
import type { DataContext } from '../data/module-data.ts'
import { kernelData } from '../data/module-data.ts'
import type { Vault } from '../vault.ts'

import { personalDataIndex } from './personal-data.sql.ts'

import { db } from './data.ts'

/*
 * The personal-data index (RS5g, in the kernel since RS5g like the references index, decision 0019's question 4):
 * one row per personal field value, holding a keyed hash of the normalised value — HMAC-SHA256 with the instance
 * secret, through the vault — never the value in clear (question 3), so the index is not one more copy of personal
 * data to secure, export and erase. Written in the write's own transaction by the part that writes the value
 * (`writePersonalData`), so privacy's look-up and erasure, the export and retention ask "which rows hold this
 * value?" with one lookup on `hash` instead of a scan of every collection.
 *
 * The parts that hold personal values in declared fields register their read and erase beside this
 * (`registerPersonalDataPart`), the way the parts that hold references answer "who uses this?": the index says which
 * rows hold a value, and the owning part reads or erases what it keeps. A part's own callback (a module's
 * registered personal-data source) keeps working until it declares entities.
 */

/** Whose copy holds a personal value: the working copy or the published version. */
export type PersonalDataState = 'latest' | 'published'

/** One personal value to store: the field path, the kind the field declares, and the value as stored. */
export interface PersonalDataInput {
  fieldPath: string
  kind: PersonalDataKind
  value: string
}

/** One indexed personal value, as the table holds it: the keyed hash, never the value in clear. */
export interface PersonalDataRow {
  hash: string
  kind: PersonalDataKind
  entity: string
  id: string
  state: PersonalDataState
  fieldPath: string
}

/**
 * The value as the index keys it: trimmed, inner whitespace collapsed, lowercased, so a look-up finds the value
 * whatever case or spacing it was saved with. A phone number also loses the characters people write it with
 * (spaces, dashes, dots, parentheses), so `+31 6 12 34 56 78` and `+31612345678` are one value.
 */
export function normalisePersonalValue(kind: PersonalDataKind, value: string): string {
  const collapsed = value.trim().replace(/\s+/g, ' ').toLowerCase()
  return kind === 'phone' ? collapsed.replace(/[ .()-]/g, '') : collapsed
}

/** The index's key for `value`: the vault's keyed hash of the normalised value. */
export function personalDataHash(vault: Vault, kind: PersonalDataKind, value: string): string {
  return vault.hash(normalisePersonalValue(kind, value))
}

/**
 * Replaces `from`'s personal values in `state` with `rows`, in the caller's transaction (the statements run as the
 * kernel). The caller — the write of the value — computes `rows` from its fields marked `personal`; a value is keyed
 * once per field path, however many times it appears. The vault keys the hashes: rotating the instance secret
 * changes every hash, and `rotate-secrets` rebuilds the index as a data migration.
 */
export async function writePersonalData(tx: DbOrTx, vault: Vault | undefined, from: { entity: string, id: string }, state: PersonalDataState, rows: readonly PersonalDataInput[]): Promise<void> {
  const asKernel = kernelData.db({ db: tx })
  // The old rows go whatever the new ones are, so a changed or deleted value leaves no stale row.
  await asKernel.delete(personalDataIndex).where(and(eq(personalDataIndex.entity, from.entity), eq(personalDataIndex.id, from.id), eq(personalDataIndex.state, state)))
  if (!rows.length) return
  if (!vault) throw new Error('The personal-data index keys its hashes with the instance secret: the vault is missing (RS5g)')
  const seen = new Set<string>()
  const values: PersonalDataRow[] = []
  for (const row of rows) {
    const hash = personalDataHash(vault, row.kind, row.value)
    const key = `${row.fieldPath}${hash}`
    if (seen.has(key)) continue
    seen.add(key)
    values.push({ hash, kind: row.kind, entity: from.entity, id: from.id, state, fieldPath: row.fieldPath })
  }
  if (values.length) await asKernel.insert(personalDataIndex).values(values)
}

/**
 * Removes `id`'s personal values of `entity` — one `state`'s, or every state when `state` is left out (the row is
 * being deleted forever).
 */
export async function deletePersonalData(tx: DbOrTx, entity: string, id: string, state?: PersonalDataState): Promise<void> {
  const asKernel = kernelData.db({ db: tx })
  const conditions = [eq(personalDataIndex.entity, entity), eq(personalDataIndex.id, id)]
  if (state) conditions.push(eq(personalDataIndex.state, state))
  await asKernel.delete(personalDataIndex).where(and(...conditions))
}

/** Every indexed personal value whose hash is `hash` — the rows holding the value `hash` keys, in no particular order. */
export async function personalDataOf(tx: DbOrTx, hash: string): Promise<PersonalDataRow[]> {
  const asKernel = kernelData.db({ db: tx })
  return await asKernel.select().from(personalDataIndex).where(eq(personalDataIndex.hash, hash)) as PersonalDataRow[]
}

/** Every indexed personal value of `entity`'s row `id` (every state), in no particular order. */
export async function personalDataOfRow(tx: DbOrTx, entity: string, id: string): Promise<PersonalDataRow[]> {
  const asKernel = kernelData.db({ db: tx })
  return await asKernel.select().from(personalDataIndex).where(and(eq(personalDataIndex.entity, entity), eq(personalDataIndex.id, id))) as PersonalDataRow[]
}

/** Removes every row of the index (a rebuild's first batch, on `rotate-secrets` as on the first fill). */
export async function clearPersonalData(tx: DbOrTx): Promise<void> {
  await kernelData.db({ db: tx }).delete(personalDataIndex)
}

// ─── the parts that hold personal values ──────────────────────────────────────────────────────────────────

/** What a part that holds personal values in declared fields answers from the index. */
export interface PersonalDataPart {
  /**
   * The located rows as records for the export: `rows` are the index's answers for the value's hash, and the
   * part reads what it keeps of each located row.
   */
  find: (ctx: DataContext, vault: Vault, rows: readonly PersonalDataRow[]) => Promise<unknown[]>
  /**
   * Erases what the located rows hold of the value, in `ctx`'s transaction (`ctx.db` is the transaction while an
   * erase runs); returns how many rows it erased.
   */
  erase: (ctx: DataContext, vault: Vault, rows: readonly PersonalDataRow[]) => Promise<number>
}

const parts = createRegistry<PersonalDataPart>('personal data part')

/** Adds a part that holds personal values in declared fields (entries for the collections, each record entity's service). */
export function registerPersonalDataPart(name: string, part: PersonalDataPart): void {
  parts.register(name, part)
}

/** Forgets a part (the catalog loads again, a test's own). */
export function unregisterPersonalDataPart(name: string): void {
  parts.unregister(name)
}

/** Every registered part, in registration order. */
export function personalDataParts(): PersonalDataPart[] {
  return [...parts.values()]
}

/** The names of the registered parts, for checking that SHADE's own are there once it has loaded. */
export function personalDataPartNames(): string[] {
  return parts.names()
}

/**
 * The index's answer for `value` (normalised and hashed as `kind`), as the records every registered part reads of
 * the located rows. The parts answer in registration order; together they are everything SHADE keeps of the value
 * in declared fields.
 */
export async function locatePersonalData(ctx: DataContext, vault: Vault, kind: PersonalDataKind, value: string): Promise<unknown[]> {
  const rows = await personalDataOf(db(ctx), personalDataHash(vault, kind, value))
  const records: unknown[] = []
  for (const part of parts.values()) records.push(...await part.find(ctx, vault, rows))
  return records
}

/**
 * The index's answer for `value`, grouped by part: each part erases what it keeps of the located rows, in the
 * caller's transaction, and returns how many rows it erased. Used by privacy's erase: the index says which rows
 * hold the value, so no scan finds them.
 */
export async function eraseLocatedPersonalData(ctx: DataContext, vault: Vault, kind: PersonalDataKind, value: string): Promise<Record<string, number>> {
  const rows = await personalDataOf(db(ctx), personalDataHash(vault, kind, value))
  const erased: Record<string, number> = {}
  if (!rows.length) return erased
  // Each part sees every located row and erases its own entity's (a row of another part's entity is not its to erase).
  for (const [name, part] of parts.entries()) {
    const count = await part.erase(ctx, vault, rows)
    if (count) erased[name] = count
  }
  return erased
}

/** Every indexed value of the entities `entities` names (for a test that no row is stale), in no particular order. */
export async function personalDataOfEntities(tx: DbOrTx, entities: readonly string[]): Promise<PersonalDataRow[]> {
  if (!entities.length) return []
  const asKernel = kernelData.db({ db: tx })
  return await asKernel.select().from(personalDataIndex).where(inArray(personalDataIndex.entity, [...entities])) as PersonalDataRow[]
}
