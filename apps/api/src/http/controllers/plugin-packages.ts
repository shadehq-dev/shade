import { inspectPluginPackage, installPluginPackage, listPluginPackages, pluginPackageFile, pluginPackagesAdmin, pluginPackagesSite, removePluginPackage, requestRestart, validation } from '@shadestack/core/services'
import { PluginAbilities } from '@shadestack/core/plugins'
import { MAX_PLUGIN_PACKAGE_BYTES } from '@shadestack/core/schema'
import { bodyLimit } from 'hono/body-limit'
import * as z from 'zod'
import type { Ctx } from '../env'
import { body, param } from '../input'

/*
 * Plugin packages with full access (routes/api.ts: /api/plugins/packages; decision 0007). Installs, updates and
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
/**
 * Installing gives the package full access: the admin's consent is part of the request, with what the consent screen
 * listed the plugin can do (`acceptAbilities`, decision 0008), which must cover what this version newly can.
 */
const InstallBody = z.object({ file: z.unknown(), acceptFullAccess: z.literal(true, { message: 'Agree to give this plugin full access' }), acceptAbilities: PluginAbilities.optional() })

/** What installing would do, for the consent screen; nothing is stored. */
export const check = async (c: Ctx) => c.json(await inspectPluginPackage(c.var.ctx, (await body(c, CheckBody)).file))
export async function install(c: Ctx) {
  const { file, acceptAbilities } = await body(c, InstallBody)
  return c.json(await installPluginPackage(c.var.ctx, file, acceptAbilities), 201)
}
export const index = async (c: Ctx) => c.json(await listPluginPackages(c.var.ctx, c.var.runtime.loadedPackages(), c.var.runtime.leftOutPackages()))

export async function destroy(c: Ctx) {
  await removePluginPackage(c.var.ctx, param(c, 'name'))
  return c.body(null, 204)
}

/** What the admin needs to show the loaded packages' screens: pages, sidebar, permissions, texts, stylesheet. */
export const admin = (c: Ctx) => c.json(pluginPackagesAdmin(c.var.ctx, c.var.runtime.installedPackages()))

/**
 * A compiled admin file of a loaded package (`/api/plugins/packages/:name/:version/admin-dist/…`). The URL names the
 * version, so it may be cached until the version changes; revalidated anyway, a reinstall keeps its version.
 */
export function file(c: Ctx) {
  const prefix = `/api/plugins/packages/${param(c, 'name')}/${param(c, 'version')}/`
  const path = c.req.path.slice(prefix.length)
  const { contents, type } = pluginPackageFile(c.var.ctx, c.var.runtime.installedPackages(), param(c, 'name'), param(c, 'version'), path)
  return c.body(contents, 200, { 'content-type': type, 'cache-control': 'private, no-cache', 'x-content-type-options': 'nosniff' })
}

/** The loaded packages' site parts, for the site build (read token). */
export const site = (c: Ctx) => c.json(pluginPackagesSite(c.var.ctx, c.var.runtime.installedPackages()))

/** Every API process restarts within seconds; in development `pnpm dev` has to be restarted by hand. */
export async function restart(c: Ctx) {
  const requested = await requestRestart(c.var.ctx)
  return c.json({ ...requested, automatic: c.var.runtime.config.restartOnRequest }, 202)
}
