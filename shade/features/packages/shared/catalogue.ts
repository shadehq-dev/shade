import * as z from 'zod'
import type { InstallPath, InstallSigner } from './install.ts'

/*
 * The module catalogue (decision 0011 point 10): a folder the operator puts in the image (`SHADE_MODULE_CATALOGUE`)
 * with module packages, one `<name>.json` each, and `purposes.json`, which says what a site may be for and which of
 * those packages each purpose preselects. A new instance's first-run step asks what the site is for from it; core
 * names no module, the catalogue does. Each chosen package then goes through the install path a manual upload takes,
 * with its checks, consent and trust.
 */

/** The catalogue's description of its purposes, a file the operator supplies. */
export const PURPOSES_FILE = 'purposes.json'

const Name = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, 'Use lowercase letters, digits and dashes').min(2).max(40)
/** A text in the admin's languages: English always, Dutch when given (the admin falls back to English). */
const Texts = z.object({ en: z.string().trim().min(1).max(200), nl: z.string().trim().min(1).max(200).optional() }).strict()

/** One purpose: what it is called, and the packages it preselects. */
export const CataloguePurpose = z.object({
  id: Name,
  title: Texts,
  description: Texts.optional(),
  plugins: z.array(Name).min(1).max(20),
  /** Ticked when the step opens. */
  preselected: z.boolean().default(false)
}).strict()
export type CataloguePurpose = z.output<typeof CataloguePurpose>

/** `purposes.json`. */
export const PurposesFile = z.object({
  purposes: z.array(CataloguePurpose).min(1).max(10),
  /** Packages listed whatever the purpose, unticked. */
  offered: z.array(Name).max(20).default([])
}).strict().superRefine((value, issue) => {
  const ids = value.purposes.map(purpose => purpose.id)
  for (const [index, id] of ids.entries()) if (ids.indexOf(id) !== index) issue.addIssue({ code: 'custom', path: ['purposes', index, 'id'], message: `Purpose ${id} is listed twice` })
})
export type PurposesFile = z.output<typeof PurposesFile>

/** One package in the catalogue, as the first-run step lists it. */
export interface CataloguePackage {
  name: string
  version: string
  description: string
  /** The modules it requires (decision 0012): installed before it. */
  requires: string[]
  /** Who signed it, as the install screen says it. */
  signer: InstallSigner['status']
  /**
   * The install path a manual upload of this file takes: `sandbox` for a sandbox package; for a server package,
   * `package` when a trusted key signed it, `approval` when not and approvals are on, else `package` (whose check
   * refuses it, as it refuses the upload).
   */
  path: InstallPath
}

/** What the first-run step shows: the purposes and the packages, or nothing (`GET /api/packages/catalogue`). */
export interface ModuleCatalogue {
  purposes: CataloguePurpose[]
  offered: string[]
  packages: CataloguePackage[]
}

/** Ending the first-run step (`POST /api/packages/setup/finish`): gone through, or skipped. */
export const FinishModuleSetupInput = z.object({ skipped: z.boolean() }).strict()

/** The packages a choice of purposes preselects, in the catalogue's order; the admin may change them. */
export function preselectedModules(catalogue: Pick<ModuleCatalogue, 'purposes' | 'packages'>, purposes: readonly string[]): string[] {
  const wanted = new Set(catalogue.purposes.filter(purpose => purposes.includes(purpose.id)).flatMap(purpose => purpose.plugins))
  return catalogue.packages.filter(item => wanted.has(item.name)).map(item => item.name)
}

/**
 * The chosen packages in install order: each after the chosen ones it requires (decision 0012), otherwise as listed.
 * A requirement that isn't chosen is left to the install's own check, which names it.
 */
export function installOrder(packages: readonly Pick<CataloguePackage, 'name' | 'requires'>[], chosen: readonly string[]): string[] {
  const byName = new Map(packages.filter(item => chosen.includes(item.name)).map(item => [item.name, item]))
  const ordered: string[] = []
  const visiting = new Set<string>()
  const visit = (name: string) => {
    if (ordered.includes(name) || visiting.has(name)) return
    visiting.add(name)
    for (const required of byName.get(name)?.requires ?? []) if (byName.has(required)) visit(required)
    visiting.delete(name)
    ordered.push(name)
  }
  for (const name of byName.keys()) visit(name)
  return ordered
}
