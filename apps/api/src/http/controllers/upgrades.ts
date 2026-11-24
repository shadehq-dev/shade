import { listUpgradeHistory, previewUpdate, SHADE_VERSION } from '@shadestack/core/services'
import { PreviewUpdateInput } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { body } from '../input.ts'

/*
 * Settings, Updates (routes/api.ts: /api/upgrades; decision 0002 point 6, batch UP1): the update history, and the
 * preview of an update from a release file the admin uploads. The preview reads the file and changes nothing.
 */

export const history = async (c: Ctx) => c.json(await listUpgradeHistory(c.var.ctx))
export const preview = async (c: Ctx) => {
  const { text } = await body(c, PreviewUpdateInput)
  return c.json(await previewUpdate(c.var.ctx, text, SHADE_VERSION))
}
