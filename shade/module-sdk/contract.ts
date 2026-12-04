/*
 * The SDK's promise to module authors (`@shadestack/module-sdk/contract`, decision 0012). `contract.json` lists every
 * name a module may rely on, with the SHADE version that added it: each entry point's exports (values and types), the
 * manifest's parts, and the admin host's imports and components (decision 0012). `sdk.test.ts` holds the SDK to it, so
 * a name is never removed or renamed by accident; the changelog (`CHANGELOG.md`) is written from it, so it cannot
 * drift. This entry point is the contract's data and the warnings about a module, for SHADE and for tools outside it (a
 * module hub, a CI linter). SHADE's own release guards are in `contract-guards.ts`, which is not an entry point.
 *
 * The rules (decision 0012):
 * - A name is added with `since`, the SHADE version it first ships in.
 * - A name is removed or renamed only after a deprecation: `deprecated.in` says since when, `deprecated.use` what to
 *   use instead. A deprecated name keeps working for at least one minor version; SHADE warns, naming the module, when
 *   a module uses one (`deprecatedUses`).
 * - It goes in `removed`, a version at least one minor after the deprecation; from SHADE 1.0, only in a major version.
 * - An `experimental` name may change in a minor version, from 1.0 too: its shape without notice, its removal after a
 *   deprecation kept for a minor version. SHADE tells a module that uses one (`experimentalNoticeOf`).
 */
import data from './contract.json' with { type: 'json' }
import { compareVersions, earliestRemoval, parseVersion } from './contract-versions.ts'

/** What the contract says of one name. */
export interface ContractName {
  /** The SHADE version it was added in. */
  since: string
  /** `value` or `type` for an entry point's exports; `part`, `import` or `component` for the others. */
  kind: string
  deprecated?: {
    /** The SHADE version that deprecated it. */
    in: string
    /** The name to use instead, in the same entry, if any. */
    use?: string
    note?: string
  }
  /** The SHADE version it was removed in; from then on it is history. */
  removed?: string
  /** It may change in a minor version (decision 0012 point 6): a manifest part whose shape is not settled yet. */
  experimental?: true
}

export interface SdkContract {
  /** Entry → name → what the contract says. Entries: `@shadestack/module-sdk/<part>`, `manifest`, `admin host …`. */
  entries: Record<string, Record<string, ContractName>>
  /** Notes per version that names can't say (a manifest part whose shape changed), and its release date if out. */
  releases: Record<string, { date: string | null, notes: string[] }>
}

/** The contract as this SHADE ships it. */
export const SDK_CONTRACT: SdkContract = data as SdkContract

/** The last SHADE version released: the newest with a `date` in `releases`; null before the first release. */
export function lastRelease(contract: SdkContract = SDK_CONTRACT): string | null {
  const released = Object.entries(contract.releases).filter(([version, release]) => release.date && parseVersion(version)).map(([version]) => version)
  return released.sort(compareVersions).pop() ?? null
}

/** A module's use of a deprecated name. */
export interface DeprecatedUse {
  entry: string
  name: string
  in: string
  use?: string
  note?: string
  /** An experimental name: it may go a minor version after its deprecation, from 1.0 too. */
  experimental?: true
}

/** Which of the names a module uses (by entry) the contract deprecates. */
export function deprecatedUses(uses: Readonly<Record<string, readonly string[]>>, contract: SdkContract = SDK_CONTRACT): DeprecatedUse[] {
  const found: DeprecatedUse[] = []
  for (const [entry, names] of Object.entries(uses)) {
    for (const name of [...new Set(names)].sort()) {
      const promised = contract.entries[entry]?.[name]
      const deprecated = promised?.deprecated
      if (deprecated) found.push({ entry, name, in: deprecated.in, ...(deprecated.use ? { use: deprecated.use } : {}), ...(deprecated.note ? { note: deprecated.note } : {}), ...(promised.experimental ? { experimental: true as const } : {}) })
    }
  }
  return found
}

/** The warning for a deprecated use, naming the module: for the API's log and `shade-module build`. */
export function deprecationWarning(plugin: string, use: DeprecatedUse): string {
  const where = use.entry === 'manifest' ? `the manifest part "${use.name}"` : `${use.name} from ${use.entry}`
  const instead = use.use ? `; use ${use.use} instead` : ''
  return `The ${plugin} plugin uses ${where}, deprecated since SHADE ${use.in}${instead}. It keeps working until at least SHADE ${earliestRemoval(use.in, use.experimental)}.${use.note ? ` ${use.note}` : ''}`
}

/**
 * The deprecation warnings for one module, each naming it: the parts its manifest sets and, given its bundled code
 * (`plugin.mjs`), the SDK's names it imports. The API logs them when it loads the module.
 */
export function deprecationWarningsOf(plugin: object & { name: string }, code?: string, contract: SdkContract = SDK_CONTRACT): string[] {
  const manifest = Object.keys(plugin).filter(key => (plugin as Record<string, unknown>)[key] !== undefined)
  return deprecatedUses({ manifest, ...(code ? sdkImportsOf(code) : {}) }, contract).map(use => deprecationWarning(plugin.name, use))
}

/** The experimental manifest parts a module sets (decision 0012 point 6), sorted. */
export function experimentalPartsOf(plugin: object, contract: SdkContract = SDK_CONTRACT): string[] {
  const parts = contract.entries.manifest ?? {}
  return Object.keys(plugin).filter(key => (plugin as Record<string, unknown>)[key] !== undefined && parts[key]?.experimental && !parts[key].removed).sort()
}

/**
 * The notice for a module that sets experimental manifest parts, naming it and them, or null: for the API's log and
 * `shade-module build`. A notice, not a warning: the parts work, but may change in a minor version.
 */
export function experimentalNoticeOf(plugin: object & { name: string }, contract: SdkContract = SDK_CONTRACT): string | null {
  const parts = experimentalPartsOf(plugin, contract)
  if (!parts.length) return null
  const named = parts.map(part => `"${part}"`).join(', ')
  return parts.length === 1
    ? `The ${plugin.name} plugin uses the experimental manifest part ${named}. It may change in a minor version of SHADE.`
    : `The ${plugin.name} plugin uses the experimental manifest parts ${named}. They may change in a minor version of SHADE.`
}

/**
 * The deprecated names of the admin host (its imports and components, used without importing them) that an admin
 * screen's source mentions, by entry: `shade-module build` warns about them, since the compiled screen no longer shows
 * which it uses.
 */
export function deprecatedHostNamesIn(source: string, contract: SdkContract = SDK_CONTRACT): Record<string, string[]> {
  const found: Record<string, string[]> = {}
  for (const [entry, names] of Object.entries(contract.entries)) {
    if (!entry.startsWith('admin host')) continue
    for (const [name, promised] of Object.entries(names)) {
      if (!promised.deprecated || promised.removed) continue
      const escaped = name.replace(/[$.*+?^(){}|[\]\\]/g, '\\$&')
      if (new RegExp(`(^|[^\\w$])${escaped}(?![\\w$])`).test(source)) (found[entry] ??= []).push(name)
    }
  }
  return found
}

/**
 * The names a bundled module (`plugin.mjs`, as `shade-module build` writes it) imports from the SDK, by entry:
 * `import { a, b as c } from "@shadestack/module-sdk/server"`. A namespace import (`* as sdk`) names nothing it can see.
 */
export function sdkImportsOf(code: string): Record<string, string[]> {
  const found: Record<string, string[]> = {}
  for (const match of code.matchAll(/^[ \t]*(?:import|export)\s*(?:type\s+)?\{([^}]*)\}\s*from\s*["'](@shadestack\/module-sdk\/[a-z-]+)["']/gm)) {
    const names = match[1]!.split(',').map(part => part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]!.trim()).filter(Boolean)
    found[match[2]!] = [...new Set([...found[match[2]!] ?? [], ...names])].sort()
  }
  return found
}
