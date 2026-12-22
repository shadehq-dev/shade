import { readdir } from 'node:fs/promises'
import { teamMemberIdOf } from '../../../../kernel/actor.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'
import { notFound, parseInput } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { verifyCatalogueIndex } from '../../../../kernel/modules/catalogue-index.ts'
import { compareVersions } from '../../../../kernel/modules/compat.ts'
import { recordAudit } from '../../../../kernel/events/index.ts'
import { withDb, inTransaction } from '../../../../kernel/context.ts'
import type { OutboundSeams } from '../../../../kernel/outbound.ts'
import type { ModuleCatalogue } from '../shared/catalogue.ts'
import { FinishModuleSetupInput } from '../shared/catalogue.ts'
import { PresetManifest } from '../shared/preset.ts'
import { catalogueSourceOf, fetchCatalogueIndex, fetchCataloguePackage } from './catalogue-fetch.ts'
import { moduleSetup } from './catalogue.sql.ts'
import { modulePackages } from './packages.sql.ts'
import { untrustedModules } from './untrusted.sql.ts'
import { db } from './data.ts'

/*
 * The module catalogue and its first-run step's API (decision 0011 point 10, amended by batch RS6c).
 * `SHADE_MODULE_CATALOGUE` names an address (the default when a preset is chosen and nothing is set) or a folder
 * (the mirror); core reads the signed `index.json` there through the catalogue's fetch (`catalogue-fetch.ts`) — the
 * presets' manifests and the packages, each checked against the image's release keys (batch RS6b). The old
 * `purposes.json` is gone: the step lists the presets, and a preset installs through the pipeline (`preset.ts`).
 * The dashboard step that read `purposes.json` is gone too (RS6d builds the first run on the owner link); this API
 * stays for it.
 */

/** What the API passes from its configuration. */
export interface CatalogueConfig {
  /** `SHADE_MODULE_CATALOGUE`: the address or folder, or null when it isn't set. */
  catalogue: string | null
  /** `SHADE_PACKAGE_APPROVAL`. */
  approvalsOn: boolean
}

/** Whether the folder source exists and holds an index; an address always may. */
async function folderHasCatalogue(dir: string): Promise<boolean> {
  try {
    return (await readdir(dir)).includes('index.json')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

/**
 * Reads the catalogue: its presets and packages from the signed index, verified against the image's release keys.
 * Null when no source is configured, or a folder that is missing or holds no index. A broken or forged index is an
 * error naming it: the operator pointed at the wrong place, or the catalogue was altered.
 */
export async function readModuleCatalogue(ctx: Pick<ServiceContext, 'releaseKeys'>, config: Pick<CatalogueConfig, 'catalogue'>, seams?: OutboundSeams): Promise<ModuleCatalogue | null> {
  const source = catalogueSourceOf(config.catalogue)
  if (!source) return null
  if (source.kind === 'folder' && !await folderHasCatalogue(source.dir)) return null
  const index = verifyCatalogueIndex(await fetchCatalogueIndex(source, seams), ctx.releaseKeys ?? [])
  const presets: ModuleCatalogue['presets'] = []
  for (const raw of index.presets) {
    const parsed = PresetManifest.safeParse(raw)
    if (parsed.success) presets.push(parsed.data)
  }
  return {
    presets,
    packages: index.packages.map(entry => ({ name: entry.name, version: entry.version, signer: 'official' as const, path: 'package' as const }))
  }
}

/** Whether the first-run step is still to come: not gone through, and no module installed (by hand, say). No permission check: the first-run services read it after their own `packages.manage` check (batch RS6d, `first-run.ts`). */
export async function moduleSetupOpen(ctx: DataContext): Promise<boolean> {
  const [finished] = await db(ctx).select({ id: moduleSetup.id }).from(moduleSetup).limit(1)
  if (finished) return false
  const [trusted] = await db(ctx).select({ name: modulePackages.name }).from(modulePackages).limit(1)
  if (trusted) return false
  const [untrusted] = await db(ctx).select({ name: untrustedModules.name }).from(untrustedModules).limit(1)
  return !untrusted
}

/**
 * What the first-run step shows (`GET /api/packages/setup`): the catalogue while the step is to come, else null.
 * Permission: `packages.manage`.
 */
export async function moduleSetupCatalogue(ctx: ServiceContext, config: CatalogueConfig, seams?: OutboundSeams): Promise<ModuleCatalogue | null> {
  assertCan(ctx.actor, 'packages.manage')
  if (!config.catalogue || !await moduleSetupOpen(ctx)) return null
  return readModuleCatalogue(ctx, config, seams)
}

/**
 * One catalogue package's file, exactly as the catalogue holds it, for the install path a manual upload takes. The
 * version is the index's newest of the name. Permission: `packages.manage`. NOT_FOUND when the catalogue has no
 * package of that name.
 */
export async function cataloguePackageFile(ctx: ServiceContext, config: CatalogueConfig, name: string, seams?: OutboundSeams): Promise<Record<string, unknown>> {
  assertCan(ctx.actor, 'packages.manage')
  const source = catalogueSourceOf(config.catalogue)
  if (!source) throw notFound({ key: 'packages.errors.catalogueNotFound' }, 'The module catalogue has no such package')
  const index = verifyCatalogueIndex(await fetchCatalogueIndex(source, seams), ctx.releaseKeys ?? [])
  const versions = index.packages.filter(entry => entry.name === name).map(entry => entry.version)
  if (!versions.length) throw notFound({ key: 'packages.errors.catalogueNotFound' }, 'The module catalogue has no such package')
  const version = versions.sort(compareVersions).at(-1)!
  // Only the fixed path the index's entry names: never a path built from the request.
  // Returns the manifest; the file bytes stay in the catalogue (format 3: fetched separately at install).
  const { file } = await fetchCataloguePackage(source, name, version, seams)
  return file as Record<string, unknown>
}

/**
 * Ends the first-run step, gone through or skipped: it doesn't ask again. Permission: `packages.manage`. Audit
 * `packages.setup`, once.
 */
export async function finishModuleSetup(ctx: ServiceContext, input: unknown): Promise<void> {
  assertCan(ctx.actor, 'packages.manage')
  const { skipped } = parseInput(FinishModuleSetupInput, input)
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [row] = await tx.insert(moduleSetup).values({ id: 1, finishedBy: teamMemberIdOf(ctx) }).onConflictDoNothing().returning()
    if (!row) return
    await recordAudit(withDb(ctx, tx), ctx, { action: 'packages.setup', targetType: 'package', summary: skipped ? 'Skipped the first-run module step' : 'Went through the first-run module step' })
  })
}
