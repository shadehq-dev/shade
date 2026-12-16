import { installFlavour } from '@shadestack/core/services'
import type { Ctx } from '../env.ts'
import { rawBody } from '../input.ts'

/*
 * The flavour install pipeline (routes/api.ts: /api/packages/flavours; decision 0019 points 5.5 and 15.7, batch RS6c).
 * Choosing a flavour fetches the signed index and the flavour's signed list from the catalogue
 * (`SHADE_MODULE_CATALOGUE`: an address or a mirror folder), installs the list's packages through the upload's path
 * (the choice accepts an official package's consent), switches the list's modules on and asks for a restart. The
 * bare flavour fetches nothing.
 */

const config = (c: Ctx) => ({ catalogue: c.var.runtime.config.moduleCatalogue })

/** Installs one flavour: `POST /api/packages/flavours/install` with `{ flavour }`. */
export async function install(c: Ctx) {
  return c.json(await installFlavour(c.var.ctx, await rawBody(c), config(c)))
}
