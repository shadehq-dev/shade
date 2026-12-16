import {
  compareEntryVersions,
  createEntry,
  deleteEntry,
  getEntry,
  getEntryGroups,
  getEntryReferrers,
  getEntryVersion,
  getSingleton,
  listEntries,
  listEntryVersions,
  patchEntry,
  publishEntry,
  restoreEntryVersion,
  saveEntry,
  setEntryGroups,
  unpublishEntry
} from '@shadestack/core/services'
import { CreateEntryInput, EntryGroupsInput, EntryListQuery, Id, ListQuery, PublishEntryInput, SaveEntryInput } from '@shadestack/core/schema'
import * as z from 'zod'
import type { Ctx } from '../env.ts'
import { body, param, query } from '../input.ts'

const RestoreBody = z.object({ baseVersionId: Id.nullable() })
/** `locale`: read in one of the site's other languages (decision 0008); default: the default language. */
const Locale = z.object({ locale: z.string().max(10).optional() })
const Read = Locale.extend({ depth: z.coerce.number().int().min(0).max(2).default(0) })
/** `since`: the version compared from (none: an empty entry). */
const Compare = Locale.extend({ since: Id.optional() })

/*
 * Entries of every collection (routes/api.ts: /api/collections/:slug; permissions `collections.<slug>.*`).
 * Singletons use `/api/collections/:slug/singleton` (id `1` in the other routes).
 */
export const index = async (c: Ctx) => c.json(await listEntries(c.var.ctx, param(c, 'slug'), query(c, EntryListQuery)))
export const store = async (c: Ctx) => c.json(await createEntry(c.var.ctx, param(c, 'slug'), await body(c, CreateEntryInput)), 201)
export const singleton = async (c: Ctx) => c.json(await getSingleton(c.var.ctx, param(c, 'slug'), query(c, Locale)))
export const show = async (c: Ctx) => c.json(await getEntry(c.var.ctx, param(c, 'slug'), param(c, 'id'), query(c, Read)))
/** What refers to this entry (RS5f): the entries of every collection that use it, from the references index. */
export const referrers = async (c: Ctx) => c.json(await getEntryReferrers(c.var.ctx, param(c, 'slug'), param(c, 'id')))

/** Saves the working copy and a snapshot (with `locale`: that language's text). 409 when `baseVersionId` is stale. */
export const update = async (c: Ctx) => c.json(await saveEntry(c.var.ctx, param(c, 'slug'), param(c, 'id'), await body(c, SaveEntryInput)))

/** Patches the working copy (RS5b): only the fields sent change, beside the full replace above. */
export const patch = async (c: Ctx) => c.json(await patchEntry(c.var.ctx, param(c, 'slug'), param(c, 'id'), await body(c, SaveEntryInput)))

export async function destroy(c: Ctx) {
  await deleteEntry(c.var.ctx, param(c, 'slug'), param(c, 'id'))
  return c.body(null, 204)
}

export const publish = async (c: Ctx) =>
  c.json(await publishEntry(c.var.ctx, param(c, 'slug'), param(c, 'id'), await body(c, PublishEntryInput)))
export const unpublish = async (c: Ctx) => c.json(await unpublishEntry(c.var.ctx, param(c, 'slug'), param(c, 'id')))
export const versions = async (c: Ctx) =>
  c.json(await listEntryVersions(c.var.ctx, param(c, 'slug'), param(c, 'id'), query(c, ListQuery)))
export const version = async (c: Ctx) =>
  c.json(await getEntryVersion(c.var.ctx, param(c, 'slug'), param(c, 'id'), param(c, 'versionId'), query(c, Locale)))
export const restoreVersion = async (c: Ctx) =>
  c.json(await restoreEntryVersion(c.var.ctx, param(c, 'slug'), param(c, 'id'), param(c, 'versionId'), await body(c, RestoreBody)))
/** What changed from `since` to this version, field by field (with `locale`: read in that language). */
export const versionChanges = async (c: Ctx) =>
  c.json(await compareEntryVersions(c.var.ctx, param(c, 'slug'), param(c, 'id'), param(c, 'versionId'), query(c, Compare)))
/** The team groups an entry belongs to, and setting them (decision 0010 point 19): admins only, session only. */
export const groups = async (c: Ctx) => c.json(await getEntryGroups(c.var.ctx, param(c, 'slug'), param(c, 'id')))
export const setGroups = async (c: Ctx) => c.json(await setEntryGroups(c.var.ctx, param(c, 'slug'), param(c, 'id'), await body(c, EntryGroupsInput)))
