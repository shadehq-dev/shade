import { importSampleContent, installFlavour, removeSampleContent, sampleContentState } from '@shadestack/core/services'

import type { Ctx } from '../env.ts'

import { rawBody } from '../input.ts'

/*
 * The flavour install pipeline (routes/api.ts: /api/packages/flavours; decision 0019 points 5.5 and 15.7, batch RS6c),
 * and the sample content per flavour (batch RS6f): choosing a flavour fetches the signed index and the flavour's signed
 * list from the catalogue (`SHADE_MODULE_CATALOGUE`: an address or a mirror folder), installs the list's packages through
 * the upload's path (the choice accepts an official package's consent), switches the list's modules on and asks for a
 * restart. The bare flavour fetches nothing. Taking a flavour's sample content fetches its signed `sample/<id>.json`,
 * verifies it and imports it through the instance import's path, marking every row in `sample_items`; "Remove sample
 * content" deletes exactly those rows again. All of it is `packages.manage`.
 */

const config = (c: Ctx) => ({ catalogue: c.var.runtime.config.moduleCatalogue })

/** Installs one flavour: `POST /api/packages/flavours/install` with `{ flavour }`. */

export async function install(c: Ctx) {
  return c.json(await installFlavour(c.var.ctx, await rawBody(c), config(c)))
}

/** Imports one flavour's sample content: `POST /api/packages/flavours/sample` with `{ flavour }`. */

export async function sample(c: Ctx) {
  return c.json(await importSampleContent(c.var.ctx, await rawBody(c), config(c)))
}

/** The sample content in place: `GET /api/packages/flavours/sample`. */

export async function sampleState(c: Ctx) {
  return c.json(await sampleContentState(c.var.ctx))
}

/** Removes the sample content: `POST /api/packages/flavours/sample/remove`. */

export async function removeSample(c: Ctx) {
  return c.json(await removeSampleContent(c.var.ctx))
}
