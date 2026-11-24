import { cataloguePackageFile, finishPluginSetup, pluginSetupCatalogue } from '@shadestack/core/services'
import type { Ctx } from '../env.ts'
import { param, rawBody } from '../input.ts'

/*
 * The first-run plugin step (routes/api.ts: /api/plugins/setup; decision 0007 point 10), from the plugin catalogue the
 * operator put in the image (`SHADE_PLUGIN_CATALOGUE`). The packages install through the routes a manual upload uses.
 * `setup` is a reserved plugin name, so this never meets `/api/plugins/<name>/*`.
 */

const config = (c: Ctx) => ({ catalogue: c.var.runtime.config.pluginCatalogue, approvalsOn: c.var.runtime.config.pluginApprovals })

/** The purposes and packages while the step is to come, else null. */
export const show = async (c: Ctx) => c.json(await pluginSetupCatalogue(c.var.ctx, config(c)))

/** One catalogue package's file, for the install path a manual upload takes. */
export const file = async (c: Ctx) => c.json(await cataloguePackageFile(c.var.ctx, config(c), param(c, 'name')))

/** Ends the step, gone through or skipped; the service checks who asks before it reads the body. */
export async function finish(c: Ctx) {
  await finishPluginSetup(c.var.ctx, await rawBody(c))
  return c.body(null, 204)
}
