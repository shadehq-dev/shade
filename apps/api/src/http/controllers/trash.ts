import { emptyTrash, listTrash, purgeEntry, purgeMedia, restoreEntry, restoreMedia } from '@shadestack/core/services'
import { TrashQuery } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { param, query } from '../input.ts'

/*
 * The trash (routes/api.ts: /api/trash; decision 0005 point 14): the entries and media deleted, until they are restored
 * or deleted forever. Permission: the collection's `delete` action, or `media.delete`; the list shows only those.
 */
export const index = async (c: Ctx) => c.json(await listTrash(c.var.ctx, query(c, TrashQuery)))
/** Deletes forever what the team member may delete: `{ deleted, kept }` (kept: still used, or more than one go takes). */
export const empty = async (c: Ctx) => c.json(await emptyTrash(c.var.ctx))

export const restoreEntryAction = async (c: Ctx) => c.json(await restoreEntry(c.var.ctx, param(c, 'slug'), param(c, 'id')))
/** 409 while anything uses it, entries in the trash included. */
export async function purgeEntryAction(c: Ctx) {
  await purgeEntry(c.var.ctx, param(c, 'slug'), param(c, 'id'))
  return c.body(null, 204)
}

export const restoreMediaAction = async (c: Ctx) => c.json(await restoreMedia(c.var.ctx, param(c, 'id')))
/** 409 while anything uses it, entries in the trash included. */
export async function purgeMediaAction(c: Ctx) {
  await purgeMedia(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}
