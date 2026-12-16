import { inspectModulePackage, inspectModulePackages, installModulePackage, installModulePackages, keptPackageSwitch, listModulePackages, modulePackageFile, modulePackagesAdmin, modulePackagesSite, removeModulePackage, requestRestart, switchToKeptPackage, type PackageTrustSettings } from '@shadestack/core/services'
import { MAX_PACKAGES_AT_ONCE, MAX_PLUGIN_PACKAGE_BYTES, type InstallModulePackageConsent, type InstallModulePackagesInput, type SwitchKeptPackageInput } from '@shadestack/core/schema'
import * as z from 'zod'
import type { Ctx } from '../env.ts'
import { body, FileBody, param } from '../input.ts'
import { limitBody } from '../middleware/body-limit.ts'

/*
 * Trusted modules' server packages (routes/api.ts: /api/packages/server; decision 0011). Installs, updates and
 * removals take effect after a restart, which `restart` asks every API process for.
 */

/** Route middleware: a server package (up to 10 MB) wrapped in JSON. */
export const fileLimit = limitBody(MAX_PLUGIN_PACKAGE_BYTES * 2, 'api.errors.serverPackageTooLarge', 'The server package is larger than 10 MB')

/**
 * Installing makes the module trusted: the admin's consent is part of the request (`acceptTrusted`), with what the
 * consent screen listed (`accepted`, decision 0011); the service checks it.
 */
const InstallBody = FileBody.loose()

/** Route middleware: up to five server packages at once (batch UP2), each up to 10 MB. */
export const filesLimit = limitBody(MAX_PLUGIN_PACKAGE_BYTES * 2 * MAX_PACKAGES_AT_ONCE, 'api.errors.serverPackagesTooLarge', 'Too much at once: up to five server packages of 10 MB each')

/** What the trust checks read besides a package: the instance's trusted keys, the image's release keys and its approval switch (decision 0011, 0019 point 6.1). */
const trustSettings = (c: Ctx): PackageTrustSettings => ({ trustedKeys: c.var.runtime.config.trustedModuleKeys, releaseKeys: c.var.runtime.config.releaseKeys, approvalsOn: c.var.runtime.config.moduleApprovals, revocations: c.var.runtime.revocations() })

/** What installing would do, for the consent screen; nothing is stored. */
export const check = async (c: Ctx) => c.json(await inspectModulePackage(c.var.ctx, (await body(c, FileBody)).file))
export async function install(c: Ctx) {
  const { file, ...consent } = await body(c, InstallBody)
  return c.json(await installModulePackage(c.var.ctx, file, consent as InstallModulePackageConsent), 201)
}
export const index = async (c: Ctx) => c.json(await listModulePackages(c.var.ctx, c.var.runtime.loadedPackages(), c.var.runtime.leftOutPackages(), trustSettings(c)))

/** Several packages under one consent (batch UP2): what installing them would do, then installing them. */
const FilesBody = z.object({ files: z.array(z.unknown()).min(1).max(MAX_PACKAGES_AT_ONCE) })
export const checkMany = async (c: Ctx) => c.json(await inspectModulePackages(c.var.ctx, (await body(c, FilesBody)).files))
export const installMany = async (c: Ctx) => c.json(await installModulePackages(c.var.ctx, await body(c, z.looseObject({})) as InstallModulePackagesInput), 201)

/** A module's kept version (batch UP2): what switching to it means, then switching. */
export const kept = async (c: Ctx) => c.json(await keptPackageSwitch(c.var.ctx, param(c, 'name'), trustSettings(c)))
export const switchKept = async (c: Ctx) => c.json(await switchToKeptPackage(c.var.ctx, param(c, 'name'), await body(c, z.looseObject({})) as SwitchKeptPackageInput, trustSettings(c)))

export async function destroy(c: Ctx) {
  await removeModulePackage(c.var.ctx, param(c, 'name'))
  return c.body(null, 204)
}

/** What the admin needs to show the loaded packages' screens: pages, sidebar, permissions, texts, stylesheet. */
export const admin = (c: Ctx) => c.json(modulePackagesAdmin(c.var.ctx, c.var.runtime.installedPackages()))

/**
 * A compiled admin file of a loaded package (`/api/packages/server/:name/:version/admin-dist/…`). The URL names the
 * version, so it may be cached until the version changes; revalidated anyway, a reinstall keeps its version.
 */
export function file(c: Ctx) {
  const prefix = `/api/packages/server/${param(c, 'name')}/${param(c, 'version')}/`
  const path = c.req.path.slice(prefix.length)
  const { contents, type } = modulePackageFile(c.var.ctx, c.var.runtime.installedPackages(), param(c, 'name'), param(c, 'version'), path)
  return c.body(contents, 200, { 'content-type': type, 'cache-control': 'private, no-cache', 'x-content-type-options': 'nosniff' })
}

/** The loaded packages' site parts, for the site build (read token). */
export const site = (c: Ctx) => c.json(modulePackagesSite(c.var.ctx, c.var.runtime.installedPackages()))

/** Every API process restarts within seconds; in development `pnpm dev` has to be restarted by hand. */
export async function restart(c: Ctx) {
  const requested = await requestRestart(c.var.ctx)
  return c.json({ ...requested, automatic: c.var.runtime.config.restartOnRequest }, 202)
}
