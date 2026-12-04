/*
 * SHADE's own release guards for the SDK contract (decision 0012 point 5): they hold `contract.json` to what the SDK
 * exports and to what the last release promised, and write `CHANGELOG.md` from it. Internal, not an entry point: the
 * API's `api:contract` command, the release script, `shade-module`'s changelog writer and the tests import this file
 * directly. The contract's data and the warnings about a module are `@shadestack/module-sdk/contract`.
 */
import { lastRelease, SDK_CONTRACT, type ContractName, type SdkContract } from './contract.ts'
import { compareVersions, earliestRemoval, parseVersion } from './contract-versions.ts'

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
  for (const [entry, names] of Object.entries(actual)) actualProblems(contract, entry, names, version, problems)
  for (const [entry, names] of Object.entries(contract.entries)) {
    for (const [name, promised] of Object.entries(names)) {
      const listed: ListedName = { contract, entry, names, name, promised, version }
      promiseProblems(listed, problems)
      // An entry point that is gone altogether has none of its names any more.
      const there = !!actual[entry] && Object.hasOwn(actual[entry]!, name)
      if (isCurrent(promised, version)) goneProblems(listed, there, problems)
      else if (compareVersions(promised.since, version) <= 0) removedProblems(listed, there, problems)
    }
  }
  return problems
}

/** One name as the contract lists it, in its entry point (`names`), judged at SHADE `version`. */
interface ListedName {
  contract: SdkContract
  entry: string
  names: Record<string, ContractName>
  name: string
  promised: ContractName
  version: string
}

/** What one entry point has that its contract doesn't list, or lists otherwise. */
function actualProblems(contract: SdkContract, entry: string, names: ActualNames[string], version: string, problems: string[]): void {
  const listed = contract.entries[entry]
  if (!listed) {
    problems.push(`${entry} is not in the contract`)
    return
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

/** What a listed name gets wrong on its own: `experimental`, its versions, and its deprecation's date and `use`. */
function promiseProblems({ entry, names, name, promised, version }: ListedName, problems: string[]): void {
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
}

/** A current name the SDK no longer has (`there` false): gone too early, or without a deprecation. */
function goneProblems({ entry, name, promised }: ListedName, there: boolean, problems: string[]): void {
  if (there) return
  problems.push(promised.deprecated
    ? `${entry}: ${name} was deprecated in ${promised.deprecated.in} and is gone; it may go no earlier than ${earliestRemoval(promised.deprecated.in, promised.experimental)}, with removed: "<that version>"`
    : `${entry}: ${name} is gone without a deprecation: deprecate it first (deprecated: { in, use }) and keep it for at least one minor version`)
}

/** A name removed by now: still exported, or removed without a deprecation, too early, or before its warning shipped. */
function removedProblems({ contract, entry, name, promised }: ListedName, there: boolean, problems: string[]): void {
  if (there) problems.push(`${entry}: ${name} is listed as removed in ${promised.removed} but is still exported`)
  if (!promised.deprecated) {
    problems.push(`${entry}: ${name} was removed in ${promised.removed} without a deprecation before`)
    return
  }
  const earliest = earliestRemoval(promised.deprecated.in, promised.experimental)
  if (compareVersions(promised.removed!, earliest) < 0) problems.push(`${entry}: ${name} was removed in ${promised.removed}, before ${earliest}: a deprecated name keeps working for at least one minor version`)
  if (!contract.releases[promised.deprecated.in]?.date) problems.push(`${entry}: ${name} was removed in ${promised.removed}, but ${promised.deprecated.in}, which deprecated it, was never released: plugin authors must have had a release with the warning first`)
  const [major, minor, patch] = parseVersion(promised.removed!) ?? [0, 0, 0]
  if (major >= 1 && !promised.experimental && (minor !== 0 || patch !== 0)) problems.push(`${entry}: ${name} was removed in ${promised.removed}: from SHADE 1.0 a name is removed only in a major version`)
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
      if (!now) problems.push(`${entry}: ${name} was in SHADE ${version}'s contract and is gone from contract.json: keep it, deprecated or removed (decision 0012)`)
      else if (now.kind !== promised.kind || now.since !== promised.since) problems.push(`${entry}: ${name} was a ${promised.kind} since ${promised.since} in SHADE ${version}'s contract, now a ${now.kind} since ${now.since}`)
    }
  }
  return problems.sort()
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
    '0012): the names of `@shadestack/module-sdk`\'s entry points, the manifest\'s parts and the admin host\'s imports and',
    'components. An experimental name may change in a minor version. Written from `contract.json` by',
    '`pnpm sdk:changelog`; `sdk.test.ts` fails when this file differs from it.',
    ''
  ]
  const code = (names: string[]) => names.map(name => `\`${name}\``).join(', ')
  for (const version of [...versions].sort((a, b) => compareVersions(b, a) || Number(a.includes('-')) - Number(b.includes('-')))) {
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
