import * as z from 'zod'

import { teamMemberIdOf } from '../../../../kernel/actor.ts'
import { advisoryLock } from '../../../../kernel/db/index.ts'
import { recordAudit } from '../../../../kernel/events/index.ts'
import { conflict, parseInput, validation } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { inTransaction, withDb, type ServiceContext } from '../../../../kernel/context.ts'
import { knownModules } from '../../../../kernel/module-switch.ts'
import { checkIndexedPackage, verifyCatalogueIndex } from '../../../../kernel/modules/catalogue-index.ts'
import { checkPresetList, verifyPresetList } from '../../../../kernel/modules/preset-list.ts'
import { installedModules } from '../../../../kernel/modules/loader.ts'
import { packageHash } from '../../../../kernel/modules/signing.ts'
import type { OutboundSeams } from '../../../../kernel/outbound.ts'
import { SHADE_VERSION } from '../../../../kernel/version.ts'
import { setModule } from '../../../settings/settings/server/index.ts'
import { BARE_PRESET, PRESET_IDS, PresetManifest, type PresetInstallReport } from '../shared/preset.ts'
import { catalogueSourceOf, defaultCatalogueSource, fetchCatalogueIndex, fetchCataloguePackage, fetchPresetList } from './catalogue-fetch.ts'
import { db } from './data.ts'
import { refreshInstalledModuleSwitch, switchInstalledModule } from './modules.ts'
import { inspectModulePackage, installModulePackage, requestRestart } from './packages.ts'
import { modules as modulesTable } from './modules.sql.ts'
import { currentRevocations } from './revocations.ts'

/*
 * The preset install pipeline (decision 0019 points 5.5 and 15.7, batch RS6c): fetch the signed index, check it
 * (RS6b), fetch the preset's signed, resolved list, check it again — the closure, the versions against the index, the
 * hashes against the packages — fetch only the packages the list names, check each and install it in the list's order
 * through the upload's path (its consent accepted by choosing the preset, listed in the report), switch the list's
 * modules on in order (M2's cascade), then restart as an admin's restart does. Each package installs in its own
 * transaction: a failure stops before the next and says which went on, so the owner can retry. The bare preset calls
 * nothing. Permission: `packages.manage`.
 */

/** The preset to install, as the first run sends it. */
export const InstallPresetInput = z.object({ preset: z.enum(PRESET_IDS) }).strict()

/** What the API passes from its configuration. */
export interface PresetConfig {
  /** `SHADE_MODULE_CATALOGUE`: an address or a folder (the mirror), or null when it isn't set (the default address is used). */
  catalogue: string | null
}

/** The consent choosing the preset gives an official package: every capability on, every `uses` agreed to. */
function acceptedByChoosing(summary: Awaited<ReturnType<typeof inspectModulePackage>>) {
  return {
    capabilities: Object.fromEntries(summary.consent.capabilities.map(item => [item.name, { on: true }])),
    uses: summary.uses
  }
}

/**
 * Installs a preset: its packages through the upload's path in the list's order, its modules switched on in the same
 * order, then a restart. The bare preset installs and switches nothing and fetches nothing. Errors: VALIDATION for
 * an unknown preset or a list that fails its checks (before anything is fetched beyond the index and the list),
 * CONFLICT for a package that fails its check at fetch, naming the packages that went on.
 */
export async function installPreset(ctx: ServiceContext, input: unknown, config: PresetConfig, options: { seams?: OutboundSeams } = {}): Promise<PresetInstallReport> {
  assertCan(ctx.actor, 'packages.manage')
  const { preset } = parseInput(InstallPresetInput, input)
  if (preset === BARE_PRESET) {
    await inTransaction(ctx, async (inTx) => {
      await recordAudit(withDb(ctx, db(inTx)), ctx, { action: 'packages.preset', targetType: 'package', targetId: preset, summary: 'Chose the bare preset: no package, no switch, nothing fetched' })
    })
    return { preset, index: null, installed: [], switchedOn: [], restartRequestedAt: null }
  }
  const source = catalogueSourceOf(config.catalogue) ?? defaultCatalogueSource()
  const releaseKeys = ctx.releaseKeys ?? []
  // The signed index, checked (RS6b): only a release key's signature reads it.
  const index = verifyCatalogueIndex(await fetchCatalogueIndex(source, options.seams), releaseKeys)
  const manifestRaw = index.presets.find(candidate => candidate && typeof candidate === 'object' && (candidate as { id?: unknown }).id === preset)
  const manifest = PresetManifest.safeParse(manifestRaw)
  if (!manifest.success) throw validation({ key: 'packages.errors.noPreset', params: { preset } }, `The catalogue's index lists no valid "${preset}" preset`)
  // The signed, resolved list, checked again before anything is fetched: the closure, the versions and hashes against the index.
  const list = verifyPresetList(await fetchPresetList(source, preset, options.seams), releaseKeys)
  const checked = checkPresetList(list, manifest.data, index, knownModules())
  if ('problem' in checked) throw validation({ key: 'packages.errors.presetList', params: { preset } }, `The "${preset}" preset's list is refused: ${checked.problem}`)
  const revocations = await currentRevocations(ctx)
  const installed: PresetInstallReport['installed'] = []
  // Each package in the list's order, fetched, checked and installed through the upload's path in its own transaction.
  for (const { module, entry } of checked.plan.packages) {
    const { file: rawFile, fileContents } = await fetchCataloguePackage(source, module.name, module.version!, options.seams)
    const file = rawFile as Record<string, unknown>
    const fail = (problem: string): never => {
      throw conflict({ key: 'packages.errors.presetPackage', params: { plugin: module.name, version: module.version!, problem } }, `The preset's ${module.name}@${module.version} failed its check: ${problem}. Installed before it: ${installed.length ? installed.map(item => `${item.name}@${item.version}`).join(', ') : 'none'}`)
    }
    if (revocations.packages.includes(packageHash(file))) fail('its hash is on the revocation list')
    const result = checkIndexedPackage(file, entry, SHADE_VERSION, releaseKeys)
    if ('problem' in result) fail(result.problem)
    const summary = await inspectModulePackage(ctx, file, fileContents)
    await installModulePackage(ctx, file, { acceptTrusted: true, accepted: acceptedByChoosing(summary) }, fileContents)
    installed.push({ name: module.name, version: module.version!, signer: 'ok' in result ? result.signer : entry.signer })
  }
  // The list's modules on, in the list's order (dependencies first, M2's cascade).
  const switchedOn: string[] = []
  for (const entry of list.modules) {
    if (entry.version === undefined) {
      await setModule(ctx, entry.name, { enabled: true })
    } else if (installedModules().some(loaded => loaded.name === entry.name)) {
      await switchInstalledModule(ctx, entry.name, true)
    } else {
      // Installed just now, the package loads at the restart: its switch row is written here, on, as the cascade asks.
      await inTransaction(ctx, async (inTx) => {
        const tx = db(inTx)
        await advisoryLock(tx, 'packages')
        await tx.insert(modulesTable).values({ name: entry.name, enabled: true, updatedBy: teamMemberIdOf(ctx) })
          .onConflictDoUpdate({ target: modulesTable.name, set: { enabled: true, updatedBy: teamMemberIdOf(ctx), updatedAt: new Date() } })
      })
      await refreshInstalledModuleSwitch(ctx)
    }
    switchedOn.push(entry.name)
  }
  const restart = await requestRestart(ctx)
  await inTransaction(ctx, async (inTx) => {
    await recordAudit(withDb(ctx, db(inTx)), ctx, {
      action: 'packages.preset',
      targetType: 'package',
      targetId: preset,
      summary: `Installed the ${preset} preset: ${installed.length ? installed.map(item => `${item.name}@${item.version}`).join(', ') : 'no package'}, switched on ${switchedOn.join(', ')}`,
      meta: { indexSequence: index.sequence, installed, switchedOn }
    })
  })
  return { preset, index: { sequence: index.sequence, date: index.date, signedBy: index.signedBy }, installed, switchedOn, restartRequestedAt: restart.requestedAt }
}
