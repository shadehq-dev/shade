import { inspectPluginPackage, installPluginPackage, listPluginPackages, removePluginPackage, requestRestart, validation } from '@shadecms/shade/core'
import { MAX_PLUGIN_PACKAGE_BYTES } from '@shadecms/shade/schema'
import { bodyLimit } from 'hono/body-limit'
import * as z from 'zod'
import type { Ctx } from '../env'
import { body, param } from '../input'

/*
 * Plugin packages with full access (routes/api.ts: /api/plugin-catalog/packages; decision 0044). Installs, updates and
 * removals take effect after a restart, which `restart` asks every API process for.
 */

/** Route middleware: a package (up to 10 MB) wrapped in JSON. */
export const fileLimit = bodyLimit({
  maxSize: MAX_PLUGIN_PACKAGE_BYTES * 2,
  onError: () => {
    throw validation('The plugin package is larger than 10 MB')
  }
})

const CheckBody = z.object({ file: z.unknown() })
/** Installing gives the package full access: the admin's consent is part of the request. */
const InstallBody = z.object({ file: z.unknown(), acceptFullAccess: z.literal(true, { message: 'Agree to give this plugin full access' }) })

/** What installing would do, for the consent screen; nothing is stored. */
export const check = async (c: Ctx) => c.json(await inspectPluginPackage(c.var.ctx, (await body(c, CheckBody)).file))
export const install = async (c: Ctx) => c.json(await installPluginPackage(c.var.ctx, (await body(c, InstallBody)).file), 201)
export const index = async (c: Ctx) => c.json(await listPluginPackages(c.var.ctx, c.var.runtime.loadedPackages()))

export async function destroy(c: Ctx) {
  await removePluginPackage(c.var.ctx, param(c, 'name'))
  return c.body(null, 204)
}

/** Every API process restarts within seconds; in development `pnpm dev` has to be restarted by hand. */
export async function restart(c: Ctx) {
  const requested = await requestRestart(c.var.ctx)
  return c.json({ ...requested, automatic: c.var.runtime.config.restartOnRequest }, 202)
}
