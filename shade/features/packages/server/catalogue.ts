import { readdir, readFile, stat } from 'node:fs/promises'
import { recordAudit } from '../../../kernel/events/index.ts'
import { join } from 'node:path'
import * as z from 'zod'
import { teamMemberIdOf } from '../../../kernel/actor.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import { notFound, parseInput } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { FinishModuleSetupInput, PURPOSES_FILE, PurposesFile, type CataloguePackage, type ModuleCatalogue } from '../shared/catalogue.ts'
import { MAX_PLUGIN_PACKAGE_BYTES } from '../shared/packages.ts'
import { moduleSetup } from './catalogue.sql.ts'
import { modulePackages } from './packages.sql.ts'
import { signatureOf } from './signatures.ts'
import { untrustedModules } from './untrusted.sql.ts'
import { withDb, inTransaction } from '../../../kernel/context.ts'
import { db } from './data.ts'

/*
 * The module catalogue and the first-run step (decision 0011 point 10). The operator puts a folder in the image
 * (`SHADE_MODULE_CATALOGUE`): module packages, one `<name>.json` each, and `purposes.json`. A new instance asks what
 * the site is for from it; the admin's choice installs each package through the path a manual upload takes, with its
 * own check, consent and trust. Core reads only files: no outside call, and no module named here.
 */

/** What the API passes from its configuration. */
export interface CatalogueConfig {
  /** `SHADE_MODULE_CATALOGUE`: the folder, or null when it isn't set. */
  catalogue: string | null
  /** `SHADE_PACKAGE_APPROVAL`. */
  approvalsOn: boolean
}

/** The fields of a package file the step lists; the install path checks the whole file again. */
const ListedPackage = z.object({
  format: z.union([z.literal(1), z.literal(2)]),
  name: z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/).min(2).max(40),
  version: z.string().min(1).max(40),
  description: z.string().max(300).default(''),
  requires: z.record(z.string(), z.string()).optional()
})

/** The package files in the folder, by name; none when the folder is missing. */
async function packageFiles(dir: string): Promise<Map<string, string>> {
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Map()
    throw error
  }
  return new Map(entries.filter(entry => entry.endsWith('.json') && entry !== PURPOSES_FILE).sort().map(entry => [entry.slice(0, -'.json'.length), join(dir, entry)]))
}

/** A package file, parsed; an error naming the file when it is too large or not JSON. */
async function readPackageFile(path: string): Promise<Record<string, unknown>> {
  if ((await stat(path)).size > MAX_PLUGIN_PACKAGE_BYTES) throw new Error(`The plugin catalogue's ${path} is larger than a package may be`)
  const parsed: unknown = JSON.parse(await readFile(path, 'utf8'))
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`The plugin catalogue's ${path} is not a package file`)
  return parsed as Record<string, unknown>
}

/**
 * Reads the catalogue: its purposes and packages, each with the path a manual upload of it takes. Null when the
 * folder isn't set, is missing or holds no package. A broken `purposes.json` or package file is an error naming it:
 * the operator built the image wrong.
 */
export async function readModuleCatalogue(ctx: Pick<ServiceContext, 'trustedModuleKeys' | 'releaseKeys'>, config: CatalogueConfig): Promise<ModuleCatalogue | null> {
  if (!config.catalogue) return null
  const files = await packageFiles(config.catalogue)
  if (!files.size) return null
  const purposesPath = join(config.catalogue, PURPOSES_FILE)
  const purposes = PurposesFile.safeParse(JSON.parse(await readFile(purposesPath, 'utf8')))
  if (!purposes.success) throw new Error(`The plugin catalogue's ${PURPOSES_FILE} is not valid: ${purposes.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`)
  const releaseSigners = (ctx.releaseKeys ?? []).map(key => ({ name: key.id, publicKey: key.publicKey }))
  const packages: CataloguePackage[] = []
  for (const [name, path] of files) {
    const file = await readPackageFile(path)
    const listed = ListedPackage.safeParse(file)
    if (!listed.success || listed.data.name !== name) throw new Error(`The plugin catalogue's ${path} is not a package named ${name}`)
    // A release key of the image signs the project's own packages (decision 0019 point 6.1): listed as official.
    const release = signatureOf(file, releaseSigners).status
    const signer = release === 'trusted' ? 'official' as const : signatureOf(file, ctx.trustedModuleKeys ?? []).status
    const installPath = listed.data.format === 1 ? 'sandbox' : signer === 'trusted' || signer === 'official' ? 'package' : config.approvalsOn ? 'approval' : 'package'
    packages.push({ name, version: listed.data.version, description: listed.data.description, requires: Object.keys(listed.data.requires ?? {}), signer, path: installPath })
  }
  return { purposes: purposes.data.purposes, offered: purposes.data.offered, packages }
}

/** Whether the step is still to come: not gone through, and no module installed (by hand, say). */
async function setupOpen(ctx: ServiceContext): Promise<boolean> {
  const [finished] = await db(ctx).select({ id: moduleSetup.id }).from(moduleSetup).limit(1)
  if (finished) return false
  const [trusted] = await db(ctx).select({ name: modulePackages.name }).from(modulePackages).limit(1)
  if (trusted) return false
  const [untrusted] = await db(ctx).select({ name: untrustedModules.name }).from(untrustedModules).limit(1)
  return !untrusted
}

/**
 * What the first-run step shows (`GET /api/packages/catalogue`): the catalogue while the step is to come, else null.
 * Permission: `packages.manage`.
 */
export async function moduleSetupCatalogue(ctx: ServiceContext, config: CatalogueConfig): Promise<ModuleCatalogue | null> {
  assertCan(ctx.actor, 'packages.manage')
  if (!config.catalogue || !await setupOpen(ctx)) return null
  return readModuleCatalogue(ctx, config)
}

/**
 * One catalogue package's file, exactly as the operator put it there, for the install path a manual upload takes.
 * Permission: `packages.manage`. NOT_FOUND when the catalogue has no package of that name.
 */
export async function cataloguePackageFile(ctx: ServiceContext, config: CatalogueConfig, name: string): Promise<Record<string, unknown>> {
  assertCan(ctx.actor, 'packages.manage')
  // Only a name the folder lists: never a path built from the request.
  const path = config.catalogue ? (await packageFiles(config.catalogue)).get(name) : undefined
  if (!path) throw notFound({ key: 'packages.errors.catalogueNotFound' }, 'The plugin catalogue has no such package')
  return readPackageFile(path)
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
    await recordAudit(withDb(ctx, tx), ctx, { action: 'packages.setup', targetType: 'package', summary: skipped ? 'Skipped the first-run plugin step' : 'Went through the first-run plugin step' })
  })
}
