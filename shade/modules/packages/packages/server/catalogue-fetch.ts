import { readFile } from 'node:fs/promises'
import { join, normalize } from 'node:path'

import { guardedFetch, type OutboundSeams, type OutboundVerdict } from '../../../../kernel/outbound.ts'
import { CATALOGUE_INDEX_PATH, presetPath, packagePath, packageFilePath, samplePath, REVOCATIONS_PATH } from '../shared/preset.ts'
import { ModulePackageFile } from '../shared/packages.ts'

/*
 * The catalogue's fetch (decision 0019 point 5.5, batch RS6c): `SHADE_MODULE_CATALOGUE` is an address
 * (`https://catalogue.shadehq.dev` by default when a preset is chosen and nothing is set) or a folder (the mirror,
 * holding the same signed files at the same paths). The fetch goes through the kernel's outbound guard to a fixed
 * path — `index.json`, `presets/<id>.json`, `packages/<name>-<version>.json` — with no query, no cookie and no header
 * naming the instance; the policy below allows the configured origin and those paths only. Nothing is fetched until a
 * preset or a catalogue install is chosen: bare calls nothing. The address's copy on GitHub is a fallback for when
 * the owner allows it in the settings (audit question 26), later.
 */

/** The catalogue's address when `SHADE_MODULE_CATALOGUE` names none: the project's own, served from `shade-catalogue`. */
export const DEFAULT_CATALOGUE_ADDRESS = 'https://catalogue.shadehq.dev'

/** Where the catalogue is read from: an address, or a folder (the mirror). */
export type CatalogueSource = { kind: 'address', url: URL } | { kind: 'folder', dir: string }

/**
 * The catalogue's source as `SHADE_MODULE_CATALOGUE` gives it: an `https://` (or `http://`) address, else a folder
 * (the mirror). Null or empty: none configured — the first-run step is absent, and a preset install falls back to
 * `defaultCatalogueSource()`.
 */
export function catalogueSourceOf(value: string | null | undefined): CatalogueSource | null {
  const text = value?.trim() ?? ''
  if (!text) return null
  if (/^https?:\/\//i.test(text)) {
    let url: URL
    try {
      url = new URL(text)
    } catch {
      throw new Error(`SHADE_MODULE_CATALOGUE: "${text}" is not an address`)
    }
    if (url.username || url.password) throw new Error('SHADE_MODULE_CATALOGUE: the address carries no user name or password')
    url.hash = ''
    return { kind: 'address', url }
  }
  return { kind: 'folder', dir: text }
}

/** The source a preset install uses when nothing is configured: the default address. */
export function defaultCatalogueSource(): CatalogueSource {
  return { kind: 'address', url: new URL(DEFAULT_CATALOGUE_ADDRESS) }
}

/** The fixed paths the catalogue holds, as path shapes: the policy allows these and nothing else. */
const FIXED_PATHS = [/^\/index\.json$/, /^\/revocations\.json$/, /^\/presets\/[a-z0-9][a-z0-9-]{0,39}\.json$/, /^\/sample\/[a-z0-9][a-z0-9-]{0,39}\.json$/, /^\/packages\/[a-z0-9][a-z0-9-]{0,38}-\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\.json$/, /^\/packages\/[a-z0-9][a-z0-9-]{0,38}-\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\.files\/[a-f0-9]{64}$/]

/**
 * The outbound policy for the catalogue's address: only the configured origin (scheme, host and port), only a fixed
 * path under it, and no query — the call names no instance, no version of one and nothing else.
 */
export function cataloguePolicy(base: URL): { check: (url: URL, hop: number) => OutboundVerdict } {
  const origin = base.origin
  return {
    check: (url) => {
      if (url.origin !== origin) return { allow: false, reason: 'host' }
      if (url.search || url.hash) return { allow: false, reason: 'address' }
      if (!FIXED_PATHS.some(shape => shape.test(url.pathname))) return { allow: false, reason: 'address' }
      return { allow: true }
    }
  }
}

/** Reads one fixed path of the catalogue as JSON: over the outbound guard for an address, from the folder for a mirror. */
async function readCatalogueJson(source: CatalogueSource, path: string, seams?: OutboundSeams): Promise<unknown> {
  if (source.kind === 'folder') {
    // Only a fixed path, resolved inside the folder: never a path built from anything else.
    const file = normalize(join(source.dir, path))
    if (!file.startsWith(normalize(source.dir))) throw new Error(`The catalogue's ${path} is outside its folder`)
    let text: string
    try {
      text = await readFile(file, 'utf8')
    } catch (error) {
      throw new Error(`The catalogue's ${path} could not be read from ${source.dir}: ${(error as NodeJS.ErrnoException).code ?? 'error'}`, { cause: error })
    }
    try {
      return JSON.parse(text)
    } catch {
      throw new Error(`The catalogue's ${path} is not JSON`)
    }
  }
  const url = new URL(`/${path}`, source.url)
  // No query, no cookie, no header naming the instance: only what every catalogue file answers to.
  const response = await guardedFetch(url, { method: 'GET', headers: { accept: 'application/json' } }, cataloguePolicy(source.url), { ...seams, owner: 'packages', redirect: 'manual' })
  if (response.status !== 200) throw new Error(`The catalogue answered ${response.status} for ${path}`)
  let json: unknown
  try {
    json = await response.json()
  } catch {
    throw new Error(`The catalogue's ${path} is not JSON`)
  }
  return json
}

/** The signed index (`index.json`), from the catalogue's address or folder. */
export function fetchCatalogueIndex(source: CatalogueSource, seams?: OutboundSeams): Promise<unknown> {
  return readCatalogueJson(source, CATALOGUE_INDEX_PATH, seams)
}

/** A preset's signed, resolved list (`presets/<id>.json`). */
export function fetchPresetList(source: CatalogueSource, id: string, seams?: OutboundSeams): Promise<unknown> {
  return readCatalogueJson(source, presetPath(id), seams)
}

/** Reads one fixed path of the catalogue as binary: over the outbound guard for an address, from the folder for a mirror. */
async function readCatalogueBinary(source: CatalogueSource, path: string, seams?: OutboundSeams): Promise<Buffer> {
  if (source.kind === 'folder') {
    const file = normalize(join(source.dir, path))
    if (!file.startsWith(normalize(source.dir))) throw new Error(`The catalogue's ${path} is outside its folder`)
    try {
      return await readFile(file)
    } catch (error) {
      throw new Error(`The catalogue's ${path} could not be read from ${source.dir}: ${(error as NodeJS.ErrnoException).code ?? 'error'}`, { cause: error })
    }
  }
  const url = new URL(`/${path}`, source.url)
  const response = await guardedFetch(url, { method: 'GET', headers: { accept: 'application/octet-stream' } }, cataloguePolicy(source.url), { ...seams, owner: 'packages', redirect: 'manual' })
  if (response.status !== 200) throw new Error(`The catalogue answered ${response.status} for ${path}`)
  return Buffer.from(await response.arrayBuffer())
}

/**
 * One package the preset's list names (`packages/<name>-<version>.json` plus its files under
 * `packages/<name>-<version>.files/<hash>`): the manifest and each file's bytes by path (format 3).
 */
export async function fetchCataloguePackage(source: CatalogueSource, name: string, version: string, seams?: OutboundSeams): Promise<{ file: unknown, fileContents: Map<string, Buffer> }> {
  const file = await readCatalogueJson(source, packagePath(name, version), seams)
  const parsed = ModulePackageFile.safeParse(file)
  if (!parsed.success) return { file, fileContents: new Map() }
  const fileContents = new Map<string, Buffer>()
  for (const ref of parsed.data.files) {
    const content = await readCatalogueBinary(source, packageFilePath(name, version, ref.hash), seams)
    fileContents.set(ref.path, content)
  }
  return { file, fileContents }
}

/** A preset's signed sample content (`sample/<id>.json`, RS6f): fetched only when the preset offers sample content. */
export function fetchSampleContent(source: CatalogueSource, id: string, seams?: OutboundSeams): Promise<unknown> {
  return readCatalogueJson(source, samplePath(id), seams)
}

/** The signed revocation list (`revocations.json`), fetched once a day when the instance uses the catalogue (batch RS6e). */
export function fetchRevocationList(source: CatalogueSource, seams?: OutboundSeams): Promise<unknown> {
  return readCatalogueJson(source, REVOCATIONS_PATH, seams)
}
