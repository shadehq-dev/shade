import { chooseFirstRun, firstRunOverview } from '@shadestack/core/services'
import type { Ctx } from '../env.ts'
import { rawBody } from '../input.ts'

/*
 * The first run on the owner link (routes/api.ts: /api/packages/first-run; decision 0019 point 5.5, batch RS6d):
 * after the owner is made, the screen sets the site's language first, then installs one flavour through RS6c's
 * pipeline (the bare flavour fetches nothing), and shows the catalogue's fetch address in plain words. The step is
 * open only while it has not been gone through; `SHADE_FLAVOUR` makes the choice at the owner's first sign-in
 * instead (auth.ts), never adding sample content.
 */

const config = (c: Ctx) => ({ catalogue: c.var.runtime.config.moduleCatalogue, flavour: c.var.runtime.config.flavour })

/** What the first run shows while the step is open, else null. */
export const show = async (c: Ctx) => c.json(await firstRunOverview(c.var.ctx, config(c)))

/** The first run's choice: `POST /api/packages/first-run` with `{ language, flavour, sampleContent }`. */
export async function choose(c: Ctx) {
  return c.json(await chooseFirstRun(c.var.ctx, await rawBody(c), config(c)))
}
