import { getRetention, previewPurge, purgeExpired, updateRetention } from '@shadestack/core/services'
import { UpdateRetentionInput } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { body } from '../input.ts'

/** How long each kind of personal data is kept (routes/api.ts: /api/retention; decision 0017). */
export const show = async (c: Ctx) => c.json(await getRetention(c.var.ctx))
export const update = async (c: Ctx) => c.json(await updateRetention(c.var.ctx, await body(c, UpdateRetentionInput)))
// What the next clean-up deletes, and running it now (by the admin, audited as them).
export const preview = async (c: Ctx) => c.json(await previewPurge(c.var.ctx))
export const run = async (c: Ctx) => c.json(await purgeExpired(c.var.ctx))
