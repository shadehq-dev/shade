import { importSampleContent, installPreset, removeSampleContent, sampleContentState } from '@shadestack/core/services'

import type { Ctx } from '../env.ts'

import { rawBody } from '../input.ts'

/*
 * The preset install pipeline (routes/api.ts: /api/packages/presets; decision 0019 points 5.5 and 15.7, batch RS6c),
 * and the sample content per preset (batch RS6f): choosing a preset fetches the signed index and the preset's signed
 * list from the catalogue (`SHADE_MODULE_CATALOGUE`: an address or a mirror folder), installs the list's packages through
 * the upload's path (the choice accepts an official package's consent), switches the list's modules on and asks for a
 * restart. The bare preset fetches nothing. Taking a preset's sample content fetches its signed `sample/<id>.json`,
 * verifies it and imports it through the instance import's path, marking every row in `sample_items`; "Remove sample
 * content" deletes exactly those rows again. All of it is `packages.manage`.
 */

const config = (c: Ctx) => ({ catalogue: c.var.runtime.config.moduleCatalogue })

/** Installs one preset: `POST /api/packages/presets/install` with `{ preset }`. */

export async function install(c: Ctx) {
  return c.json(await installPreset(c.var.ctx, await rawBody(c), config(c)))
}

/** Imports one preset's sample content: `POST /api/packages/presets/sample` with `{ preset }`. */

export async function sample(c: Ctx) {
  return c.json(await importSampleContent(c.var.ctx, await rawBody(c), config(c)))
}

/** The sample content in place: `GET /api/packages/presets/sample`. */

export async function sampleState(c: Ctx) {
  return c.json(await sampleContentState(c.var.ctx))
}

/** Removes the sample content: `POST /api/packages/presets/sample/remove`. */

export async function removeSample(c: Ctx) {
  return c.json(await removeSampleContent(c.var.ctx))
}
