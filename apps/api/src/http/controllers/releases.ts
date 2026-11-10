import { addToRelease, createRelease, deleteRelease, getRelease, listReleases, publishRelease, releaseOfItem, removeFromRelease, updateRelease } from '@shadestack/core/services'
import { AddToReleaseInput, CreateReleaseInput, PublishReleaseInput, ReleaseListQuery, ReleaseTarget, UpdateReleaseInput } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { body, param, query } from '../input.ts'

/** Releases (routes/api.ts: /api/releases; decision 0012). Scheduling one goes through /api/schedules. */
export const index = async (c: Ctx) => c.json(await listReleases(c.var.ctx, query(c, ReleaseListQuery)))
export const forItem = async (c: Ctx) => c.json(await releaseOfItem(c.var.ctx, query(c, ReleaseTarget)))
export const show = async (c: Ctx) => c.json(await getRelease(c.var.ctx, param(c, 'id')))
export const store = async (c: Ctx) => c.json(await createRelease(c.var.ctx, await body(c, CreateReleaseInput)), 201)
export const update = async (c: Ctx) => c.json(await updateRelease(c.var.ctx, param(c, 'id'), await body(c, UpdateReleaseInput)))
export const destroy = async (c: Ctx) => {
  await deleteRelease(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}
export const addItem = async (c: Ctx) => c.json(await addToRelease(c.var.ctx, param(c, 'id'), await body(c, AddToReleaseInput)), 201)
export const removeItem = async (c: Ctx) => c.json(await removeFromRelease(c.var.ctx, param(c, 'id'), param(c, 'itemId')))
export const publish = async (c: Ctx) => c.json(await publishRelease(c.var.ctx, param(c, 'id'), await body(c, PublishReleaseInput)))
