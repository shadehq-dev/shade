/*
 * The SDK's promise to plugin authors (`@shadestack/plugin-sdk/contract`, decision 0009). `contract.json` lists every
 * name a plugin may rely on, with the SHADE version that added it: each entry point's exports (values and types), the
 * manifest's parts, and the admin host's imports and components (decision 0009). `sdk.test.ts` holds the SDK to it, so
 * a name is never removed or renamed by accident; the changelog (`CHANGELOG.md`) is written from it, so it cannot
 * drift. No imports but the list: the API, `shade-plugin` and the tests read it alike.
 *
 * The rules (decision 0009):
 * - A name is added with `since`, the SHADE version it first ships in.
 * - A name is removed or renamed only after a deprecation: `deprecated.in` says since when, `deprecated.use` what to
 *   use instead. A deprecated name keeps working for at least one minor version; SHADE warns, naming the plugin, when
 *   a plugin uses one (`deprecatedUses`).
 * - It goes in `removed`, a version at least one minor after the deprecation; from SHADE 1.0, only in a major version.
 * - An `experimental` name may change in a minor version, from 1.0 too: its shape without notice, its removal after a
 *   deprecation kept for a minor version. SHADE tells a plugin that uses one (`experimentalNoticeOf`).
 */
import data from './contract.json' with { type: 'json' }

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
  /** It may change in a minor version (decision 0009 point 6): a manifest part whose shape is not settled yet. */
  experimental?: true
}

export interface SdkContract {
  /** Entry → name → what the contract says. Entries: `@shadestack/plugin-sdk/<part>`, `manifest`, `admin host …`. */
  entries: Record<string, Record<string, ContractName>>
  /** Notes per version that names can't say (a manifest part whose shape changed), and its release date if out. */
  releases: Record<string, { date: string | null, notes: string[] }>
}

/** The contract as this SHADE ships it. */
export const SDK_CONTRACT: SdkContract = data as SdkContract

type Version = [number, number, number]

function parseVersion(version: string): Version | null {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

function compareVersions(a: string, b: string): number {
  const [x, y] = [parseVersion(a) ?? [0, 0, 0], parseVersion(b) ?? [0, 0, 0]]
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! - y[i]!
  return 0
}

/**
 * The first version a name deprecated in `version` may be gone in: the next minor; from 1.0 the next major, but the
 * next minor still for an experimental name (decision 0009 point 6).
 */
export function earliestRemoval(version: string, experimental = false): string {
  const [major, minor] = parseVersion(version) ?? [0, 0, 0]
  return major >= 1 && !experimental ? `${major + 1}.0.0` : `${major}.${minor + 1}.0`
}

/** True while `name` is part of SHADE `version`: added by then, and not removed yet. */
const isCurrent = (name: ContractName, version: string) => compareVersions(name.since, version) <= 0 && (!name.removed || compareVersions(name.removed, version) > 0)

/** What SHADE `version` actually has, per entry: each name and its kind (a `deprecated` tag where one can be seen). */
export type ActualNames = Record<string, Record<string, { kind: string, deprecated?: boolean }>>

/**
 * Where the SDK breaks its contract at SHADE `version`, in words; empty when it keeps it:
 * - a name it has that the contract doesn't list (add it, with `since`), or of another kind;
 * - a name the contract lists that it no longer has, without a deprecation and a removal at least one minor later
 *   (from 1.0: in a major version); a whole entry point gone counts as every name of it gone;
 * - a deprecation dated before the name was added, or a removal whose deprecation was never released (a version
 *   with a `date` in `releases`): a deprecation must have shipped before the name may go;
 * - a deprecated name without a `@deprecated` tag where one can be seen, or pointing at a name that isn't there;
 * - an `experimental` that is not `true`;
 * - versions that are not `x.y.z` or lie after `version`.
 */
export function contractProblems(contract: SdkContract, actual: ActualNames, version: string): string[] {
  const problems: string[] = []
  for (const [entry, names] of Object.entries(actual)) {
    const listed = contract.entries[entry]
    if (!listed) {
      problems.push(`${entry} is not in the contract`)
      continue
    }
    for (const [name, found] of Object.entries(names)) {
      const promised = listed[name]
      if (!promised || !isCurrent(promised, version)) problems.push(`${entry}: ${name} is not in the contract; add it with since: "${version}"`)
      else if (promised.kind !== found.kind) problems.push(`${entry}: ${name} is a ${found.kind}, the contract says ${promised.kind}: changing it breaks plugins`)
      else if (found.deprecated !== undefined && found.deprecated !== !!promised.deprecated) {
        problems.push(promised.deprecated ? `${entry}: ${name} is deprecated: give it a @deprecated tag` : `${entry}: ${name} has a @deprecated tag: deprecate it in the contract too`)
      }
    }
  }
  for (const [entry, names] of Object.entries(contract.entries)) {
    for (const [name, promised] of Object.entries(names)) {
      if (promised.experimental !== undefined && promised.experimental !== true) problems.push(`${entry}: ${name}'s experimental is ${JSON.stringify(promised.experimental)}: it is true or left out`)
      for (const [what, value] of [['since', promised.since], ['deprecated.in', promised.deprecated?.in], ['removed', promised.removed]] as const) {
        if (value === undefined) continue
        if (!parseVersion(value)) problems.push(`${entry}: ${name}'s ${what} "${value}" is not a version such as 1.2.0`)
        else if (what !== 'removed' && compareVersions(value, version) > 0) problems.push(`${entry}: ${name}'s ${what} ${value} is after this version, ${version}`)
      }
      if (promised.deprecated && parseVersion(promised.deprecated.in) && compareVersions(promised.deprecated.in, promised.since) < 0) {
        problems.push(`${entry}: ${name} is deprecated in ${promised.deprecated.in}, before it was added in ${promised.since}`)
      }
      if (promised.deprecated?.use && !(Object.hasOwn(names, promised.deprecated.use) && isCurrent(names[promised.deprecated.use]!, version))) {
        problems.push(`${entry}: ${name} says to use ${promised.deprecated.use}, which is not there`)
      }
      // An entry point that is gone altogether has none of its names any more.
      const there = !!actual[entry] && Object.hasOwn(actual[entry]!, name)
      if (isCurrent(promised, version)) {
        if (!there) {
          problems.push(promised.deprecated
            ? `${entry}: ${name} was deprecated in ${promised.deprecated.in} and is gone; it may go no earlier than ${earliestRemoval(promised.deprecated.in, promised.experimental)}, with removed: "<that version>"`
            : `${entry}: ${name} is gone without a deprecation: deprecate it first (deprecated: { in, use }) and keep it for at least one minor version`)
        }
        continue
      }
      if (compareVersions(promised.since, version) > 0) continue
      // Removed by now.
      if (there) problems.push(`${entry}: ${name} is listed as removed in ${promised.removed} but is still exported`)
      if (!promised.deprecated) problems.push(`${entry}: ${name} was removed in ${promised.removed} without a deprecation before`)
      else {
        const earliest = earliestRemoval(promised.deprecated.in, promised.experimental)
        if (compareVersions(promised.removed!, earliest) < 0) problems.push(`${entry}: ${name} was removed in ${promised.removed}, before ${earliest}: a deprecated name keeps working for at least one minor version`)
        if (!contract.releases[promised.deprecated.in]?.date) problems.push(`${entry}: ${name} was removed in ${promised.removed}, but ${promised.deprecated.in}, which deprecated it, was never released: plugin authors must have had a release with the warning first`)
        const [major, minor, patch] = parseVersion(promised.removed!) ?? [0, 0, 0]
        if (major >= 1 && !promised.experimental && (minor !== 0 || patch !== 0)) problems.push(`${entry}: ${name} was removed in ${promised.removed}: from SHADE 1.0 a name is removed only in a major version`)
      }
    }
  }
  return problems
}

/** The last SHADE version released: the newest with a `date` in `releases`; null before the first release. */
export function lastRelease(contract: SdkContract = SDK_CONTRACT): string | null {
  const released = Object.entries(contract.releases).filter(([version, release]) => release.date && parseVersion(version)).map(([version]) => version)
  return released.sort(compareVersions).pop() ?? null
}

/**
 * Where `current` drops what the `released` contract (the last release's, from its tag) promised: a name that is no
 * longer listed at all, or listed with another kind or `since`. `contractProblems` judges the names that are listed,
 * deprecated or removed; this catches a name taken out of the code and the contract together, which it cannot see.
 */
export function releasedContractProblems(released: SdkContract, current: SdkContract): string[] {
  const version = lastRelease(released) ?? 'the last release'
  const problems: string[] = []
  for (const [entry, names] of Object.entries(released.entries)) {
    for (const [name, promised] of Object.entries(names)) {
      const now = current.entries[entry]?.[name]
      if (!now) problems.push(`${entry}: ${name} was in SHADE ${version}'s contract and is gone from contract.json: keep it, deprecated or removed (decision 0009)`)
      else if (now.kind !== promised.kind || now.since !== promised.since) problems.push(`${entry}: ${name} was a ${promised.kind} since ${promised.since} in SHADE ${version}'s contract, now a ${now.kind} since ${now.since}`)
    }
  }
  return problems.sort()
}

/** A plugin's use of a deprecated name. */
export interface DeprecatedUse {
  entry: string
  name: string
  in: string
  use?: string
  note?: string
  /** An experimental name: it may go a minor version after its deprecation, from 1.0 too. */
  experimental?: true
}

/** Which of the names a plugin uses (by entry) the contract deprecates. */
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

/** The warning for a deprecated use, naming the plugin: for the API's log and `shade-plugin build`. */
export function deprecationWarning(plugin: string, use: DeprecatedUse): string {
  const where = use.entry === 'manifest' ? `the manifest part "${use.name}"` : `${use.name} from ${use.entry}`
  const instead = use.use ? `; use ${use.use} instead` : ''
  return `The ${plugin} plugin uses ${where}, deprecated since SHADE ${use.in}${instead}. It keeps working until at least SHADE ${earliestRemoval(use.in, use.experimental)}.${use.note ? ` ${use.note}` : ''}`
}

/**
 * The deprecation warnings for one plugin, each naming it: the parts its manifest sets and, given its bundled code
 * (`plugin.mjs`), the SDK's names it imports. The API logs them when it loads the plugin.
 */
export function deprecationWarningsOf(plugin: object & { name: string }, code?: string, contract: SdkContract = SDK_CONTRACT): string[] {
  const manifest = Object.keys(plugin).filter(key => (plugin as Record<string, unknown>)[key] !== undefined)
  return deprecatedUses({ manifest, ...(code ? sdkImportsOf(code) : {}) }, contract).map(use => deprecationWarning(plugin.name, use))
}

/** The experimental manifest parts a plugin sets (decision 0009 point 6), sorted. */
export function experimentalPartsOf(plugin: object, contract: SdkContract = SDK_CONTRACT): string[] {
  const parts = contract.entries.manifest ?? {}
  return Object.keys(plugin).filter(key => (plugin as Record<string, unknown>)[key] !== undefined && parts[key]?.experimental && !parts[key].removed).sort()
}

/**
 * The notice for a plugin that sets experimental manifest parts, naming it and them, or null: for the API's log and
 * `shade-plugin build`. A notice, not a warning: the parts work, but may change in a minor version.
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
 * screen's source mentions, by entry: `shade-plugin build` warns about them, since the compiled screen no longer shows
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
 * The names a bundled plugin (`plugin.mjs`, as `shade-plugin build` writes it) imports from the SDK, by entry:
 * `import { a, b as c } from "@shadestack/plugin-sdk/server"`. A namespace import (`* as sdk`) names nothing it can see.
 */
export function sdkImportsOf(code: string): Record<string, string[]> {
  const found: Record<string, string[]> = {}
  for (const match of code.matchAll(/^[ \t]*(?:import|export)\s*(?:type\s+)?\{([^}]*)\}\s*from\s*["'](@shadestack\/plugin-sdk\/[a-z-]+)["']/gm)) {
    const names = match[1]!.split(',').map(part => part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]!.trim()).filter(Boolean)
    found[match[2]!] = [...new Set([...found[match[2]!] ?? [], ...names])].sort()
  }
  return found
}

/** The changelog, as `CHANGELOG.md` holds it: per version, newest first, what was added, deprecated and removed. */
export function changelogOf(contract: SdkContract = SDK_CONTRACT): string {
  const versions = new Set(Object.keys(contract.releases))
  for (const names of Object.values(contract.entries)) {
    for (const name of Object.values(names)) {
      versions.add(name.since)
      if (name.deprecated) versions.add(name.deprecated.in)
      if (name.removed) versions.add(name.removed)
    }
  }
  const lines = [
    '# Changelog of the plugin SDK',
    '',
    'What each SHADE version added to the plugin SDK\'s contract, marked experimental, deprecated or removed (decision',
    '0009): the names of `@shadestack/plugin-sdk`\'s entry points, the manifest\'s parts and the admin host\'s imports and',
    'components. An experimental name may change in a minor version. Written from `contract.json` by',
    '`pnpm sdk:changelog`; `sdk.test.ts` fails when this file differs from it.',
    ''
  ]
  const code = (names: string[]) => names.map(name => `\`${name}\``).join(', ')
  for (const version of [...versions].sort((a, b) => compareVersions(b, a))) {
    const release = contract.releases[version]
    lines.push(`## ${version}${release?.date ? ` (${release.date})` : ' (not released yet)'}`, '')
    for (const note of release?.notes ?? []) lines.push(`- ${note}`)
    if (release?.notes.length) lines.push('')
    const section = (title: string, pick: (name: ContractName) => boolean, describe: (entry: string, names: [string, ContractName][]) => string[]) => {
      const rows = Object.entries(contract.entries).flatMap(([entry, names]) => {
        const picked = Object.entries(names).filter(([, name]) => pick(name)).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
        return picked.length ? describe(entry, picked) : []
      })
      if (rows.length) lines.push(`### ${title}`, '', ...rows, '')
    }
    section('Added', name => name.since === version, (entry, names) => {
      const kinds = [...new Set(names.map(([, name]) => name.kind))].sort()
      return kinds.map(kind => `- ${entry} (${kind}s): ${code(names.filter(([, name]) => name.kind === kind).map(([name]) => name))}`)
    })
    section('Deprecated', name => name.deprecated?.in === version, (entry, names) => names.map(([name, { deprecated, experimental }]) =>
      `- ${entry}: \`${name}\`${deprecated!.use ? `, use \`${deprecated!.use}\`` : ''}${deprecated!.note ? `. ${deprecated!.note}` : ''}. Kept until at least ${earliestRemoval(version, experimental)}.`))
    section('Experimental (may change in a minor version)', name => !!name.experimental && name.since === version, (entry, names) => [`- ${entry}: ${code(names.map(([name]) => name))}`])
    section('Removed', name => name.removed === version, (entry, names) => [`- ${entry}: ${code(names.map(([name]) => name))}`])
  }
  return `${lines.join('\n').trimEnd()}\n`
}
