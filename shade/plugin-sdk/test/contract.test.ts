import { describe, expect, it } from 'vitest'
import { deprecatedUses, deprecationWarning, experimentalNoticeOf, experimentalPartsOf, lastRelease, sdkImportsOf, type SdkContract } from '../contract.ts'
import { changelogOf, contractProblems, releasedContractProblems, type ActualNames } from '../contract-guards.ts'
import { earliestRemoval } from '../contract-versions.ts'

/*
 * The rules of the SDK's contract (decision 0009), on a small contract of their own: `sdk.test.ts` holds the real SDK
 * to the real contract with the same function.
 */

const SERVER = '@shadestack/plugin-sdk/server'

/** A contract with `listEntries` (0.1.0) and whatever a test adds; `released`: versions out, with a date. */
const contract = (names: SdkContract['entries'][string] = {}, released: string[] = []): SdkContract => ({
  entries: { [SERVER]: { listEntries: { since: '0.1.0', kind: 'value' }, ...names } },
  releases: Object.fromEntries(released.map(version => [version, { date: '2026-11-02', notes: [] }]))
})
const actual = (names: Record<string, 'value' | 'type'>, deprecated: string[] = []): ActualNames =>
  ({ [SERVER]: Object.fromEntries(Object.entries(names).map(([name, kind]) => [name, { kind, deprecated: deprecated.includes(name) }])) })

describe('the SDK’s contract', () => {
  it('holds when the SDK has exactly the names the contract lists', () => {
    expect(contractProblems(contract(), actual({ listEntries: 'value' }), '0.1.0')).toEqual([])
  })

  it('refuses a name it doesn’t list, one listed of another kind, and one removed or renamed without a deprecation', () => {
    expect(contractProblems(contract(), actual({ listEntries: 'value', getEntry: 'value' }), '0.1.0')).toEqual([`${SERVER}: getEntry is not in the contract; add it with since: "0.1.0"`])
    expect(contractProblems(contract(), actual({ listEntries: 'type' }), '0.1.0')).toEqual([`${SERVER}: listEntries is a type, the contract says value: changing it breaks plugins`])
    // Renamed: the new name is new, the old one gone without a deprecation.
    expect(contractProblems(contract({ findEntries: { since: '0.1.0', kind: 'value' } }), actual({ findEntries: 'value' }), '0.1.0'))
      .toEqual([`${SERVER}: listEntries is gone without a deprecation: deprecate it first (deprecated: { in, use }) and keep it for at least one minor version`])
    // Listing a removal without a deprecation before it does not help.
    expect(contractProblems(contract({ listEntries: { since: '0.1.0', kind: 'value', removed: '0.2.0' } }), actual({}), '0.2.0'))
      .toEqual([`${SERVER}: listEntries was removed in 0.2.0 without a deprecation before`])
  })

  it('keeps a deprecated name for at least one minor version, with a @deprecated tag, pointing at a name that is there', () => {
    const deprecated = { listEntries: { since: '0.1.0', kind: 'value', deprecated: { in: '0.2.0', use: 'findEntries' } }, findEntries: { since: '0.2.0', kind: 'value' } }
    expect(contractProblems(contract(deprecated), actual({ listEntries: 'value', findEntries: 'value' }, ['listEntries']), '0.2.0')).toEqual([])
    expect(contractProblems(contract(deprecated), actual({ listEntries: 'value', findEntries: 'value' }), '0.2.0')).toEqual([`${SERVER}: listEntries is deprecated: give it a @deprecated tag`])
    expect(contractProblems(contract(), actual({ listEntries: 'value' }, ['listEntries']), '0.1.0')).toEqual([`${SERVER}: listEntries has a @deprecated tag: deprecate it in the contract too`])
    // Gone in the same minor version it was deprecated in: too early.
    expect(contractProblems(contract(deprecated), actual({ findEntries: 'value' }), '0.2.1'))
      .toEqual([`${SERVER}: listEntries was deprecated in 0.2.0 and is gone; it may go no earlier than 0.3.0, with removed: "<that version>"`])
    expect(contractProblems(contract({ ...deprecated, listEntries: { ...deprecated.listEntries, removed: '0.2.1' } }, ['0.2.0']), actual({ findEntries: 'value' }), '0.2.1'))
      .toEqual([`${SERVER}: listEntries was removed in 0.2.1, before 0.3.0: a deprecated name keeps working for at least one minor version`])
    // One minor version later it may go, and is then history.
    expect(contractProblems(contract({ ...deprecated, listEntries: { ...deprecated.listEntries, removed: '0.3.0' } }, ['0.2.0']), actual({ findEntries: 'value' }), '0.3.0')).toEqual([])
    expect(contractProblems(contract({ ...deprecated, listEntries: { ...deprecated.listEntries, removed: '0.3.0' } }, ['0.2.0']), actual({ findEntries: 'value', listEntries: 'value' }, ['listEntries']), '0.3.0'))
      .toEqual([`${SERVER}: listEntries is not in the contract; add it with since: "0.3.0"`, `${SERVER}: listEntries is listed as removed in 0.3.0 but is still exported`])
    expect(contractProblems(contract({ listEntries: { since: '0.1.0', kind: 'value', deprecated: { in: '0.1.0', use: 'nothing' } } }), actual({ listEntries: 'value' }, ['listEntries']), '0.1.0'))
      .toEqual([`${SERVER}: listEntries says to use nothing, which is not there`])
  })

  it('from SHADE 1.0, removes a name only in a major version', () => {
    const deprecated = (removed: string) => contract({ listEntries: { since: '0.1.0', kind: 'value', deprecated: { in: '1.4.0' }, removed } }, ['1.4.0'])
    expect(earliestRemoval('1.4.0')).toBe('2.0.0')
    expect(earliestRemoval('0.4.2')).toBe('0.5.0')
    expect(contractProblems(deprecated('1.5.0'), actual({}), '1.5.0')).toEqual([
      `${SERVER}: listEntries was removed in 1.5.0, before 2.0.0: a deprecated name keeps working for at least one minor version`,
      `${SERVER}: listEntries was removed in 1.5.0: from SHADE 1.0 a name is removed only in a major version`
    ])
    expect(contractProblems(deprecated('2.0.0'), actual({}), '2.0.0')).toEqual([])
  })

  it('refuses versions that are not versions, or lie after this one', () => {
    expect(contractProblems(contract({ getEntry: { since: 'next', kind: 'value' } }), actual({ listEntries: 'value', getEntry: 'value' }), '0.1.0')).toEqual([`${SERVER}: getEntry's since "next" is not a version such as 1.2.0`])
    expect(contractProblems(contract({ getEntry: { since: '0.2.0', kind: 'value' } }), actual({ listEntries: 'value', getEntry: 'value' }), '0.1.0')).toEqual([
      `${SERVER}: getEntry is not in the contract; add it with since: "0.1.0"`,
      `${SERVER}: getEntry's since 0.2.0 is after this version, 0.1.0`
    ])
    expect(contractProblems(contract(), { other: {}, ...actual({ listEntries: 'value' }) }, '0.1.0')).toEqual(['other is not in the contract'])
    // A removal that is no version is refused as such, and judged as removed by now.
    expect(contractProblems(contract({ listEntries: { since: '0.1.0', kind: 'value', deprecated: { in: '0.1.0' }, removed: 'soon' } }, ['0.1.0']), actual({}), '0.2.0')).toEqual([
      `${SERVER}: listEntries's removed "soon" is not a version such as 1.2.0`,
      `${SERVER}: listEntries was removed in soon, before 0.2.0: a deprecated name keeps working for at least one minor version`
    ])
  })

  it('counts an entry point that is gone as every name of it gone', () => {
    expect(contractProblems(contract(), {}, '0.1.0')).toEqual([`${SERVER}: listEntries is gone without a deprecation: deprecate it first (deprecated: { in, use }) and keep it for at least one minor version`])
  })

  it('refuses a deprecation dated before the name was added, and a removal whose deprecation never shipped', () => {
    const late = { getEntry: { since: '0.2.0', kind: 'value', deprecated: { in: '0.1.0' } } }
    expect(contractProblems(contract(late), actual({ listEntries: 'value', getEntry: 'value' }, ['getEntry']), '0.2.0'))
      .toEqual([`${SERVER}: getEntry is deprecated in 0.1.0, before it was added in 0.2.0`])
    // Deprecated in 0.1.0 and removed in 0.2.0, with 0.1.0 never released: no plugin author saw the warning.
    const unshipped = contract({ listEntries: { since: '0.1.0', kind: 'value', deprecated: { in: '0.1.0' }, removed: '0.2.0' } })
    expect(contractProblems(unshipped, actual({}), '0.2.0'))
      .toEqual([`${SERVER}: listEntries was removed in 0.2.0, but 0.1.0, which deprecated it, was never released: plugin authors must have had a release with the warning first`])
    expect(contractProblems({ ...unshipped, releases: { '0.1.0': { date: '2026-11-02', notes: [] } } }, actual({}), '0.2.0')).toEqual([])
  })
})

describe('deprecated names a plugin uses', () => {
  const deprecated = contract({ listEntries: { since: '0.1.0', kind: 'value', deprecated: { in: '0.2.0', use: 'findEntries', note: 'It reads drafts too.' } }, findEntries: { since: '0.2.0', kind: 'value' } })

  it('finds the names a bundled plugin imports from the SDK, renamed or not', () => {
    const code = [
      'import { definePlugin, listEntries as listEntries2, getEntry } from "@shadestack/plugin-sdk/server";',
      'import { z } from "zod";',
      'import {',
      '  defineBlock',
      '} from "@shadestack/plugin-sdk/shared";',
      'const text = "import { nothing } from \'@shadestack/plugin-sdk/server\'";'
    ].join('\n')
    expect(sdkImportsOf(code)).toEqual({ [SERVER]: ['definePlugin', 'getEntry', 'listEntries'], '@shadestack/plugin-sdk/shared': ['defineBlock'] })
  })

  it('says which are deprecated, with a warning naming the plugin, what to use and until when it keeps working', () => {
    const uses = deprecatedUses({ [SERVER]: ['findEntries', 'listEntries'], manifest: ['name'] }, deprecated)
    expect(uses).toEqual([{ entry: SERVER, name: 'listEntries', in: '0.2.0', use: 'findEntries', note: 'It reads drafts too.' }])
    expect(deprecationWarning('shop', uses[0]!)).toBe('The shop plugin uses listEntries from @shadestack/plugin-sdk/server, deprecated since SHADE 0.2.0; use findEntries instead. It keeps working until at least SHADE 0.3.0. It reads drafts too.')
    expect(deprecationWarning('shop', { entry: 'manifest', name: 'requires', in: '1.2.0' })).toBe('The shop plugin uses the manifest part "requires", deprecated since SHADE 1.2.0. It keeps working until at least SHADE 2.0.0.')
  })
})

describe('experimental manifest parts (decision 0009 point 6)', () => {
  const contract: SdkContract = {
    entries: {
      manifest: {
        name: { since: '0.1.0', kind: 'part' },
        consent: { since: '0.1.0', kind: 'part', experimental: true },
        forms: { since: '0.1.0', kind: 'part', experimental: true },
        sandbox: { since: '0.1.0', kind: 'part', experimental: true, deprecated: { in: '0.1.0' }, removed: '0.2.0' }
      }
    },
    releases: { '0.1.0': { date: '2026-11-20', notes: [] } }
  }

  it('names the experimental parts a plugin sets, and only those it sets and SHADE still has', () => {
    expect(experimentalPartsOf({ name: 'shop', forms: {}, consent: {}, sandbox: {}, alerts: undefined }, contract)).toEqual(['consent', 'forms'])
    expect(experimentalPartsOf({ name: 'shop', forms: undefined }, contract)).toEqual([])
  })

  it('gives one notice per plugin, naming it and its experimental parts, and none for a plugin that sets none', () => {
    const withForms = { name: 'shop', forms: {} }
    const withBoth = { name: 'shop', forms: {}, consent: {} }
    expect(experimentalNoticeOf(withForms, contract)).toBe('The shop plugin uses the experimental manifest part "forms". It may change in a minor version of SHADE.')
    expect(experimentalNoticeOf(withBoth, contract)).toBe('The shop plugin uses the experimental manifest parts "consent", "forms". They may change in a minor version of SHADE.')
    expect(experimentalNoticeOf({ name: 'shop' }, contract)).toBeNull()
  })

  it('lets an experimental name go in a minor version from 1.0, still after a deprecation; any other only in a major', () => {
    const gone = (experimental: boolean): SdkContract => ({
      entries: { manifest: { forms: { since: '1.0.0', kind: 'part', deprecated: { in: '1.1.0' }, removed: '1.2.0', ...(experimental ? { experimental: true as const } : {}) } } },
      releases: { '1.0.0': { date: '2027-01-01', notes: [] }, '1.1.0': { date: '2027-02-01', notes: [] } }
    })
    expect(contractProblems(gone(true), { manifest: {} }, '1.2.0')).toEqual([])
    expect(earliestRemoval('1.1.0', true)).toBe('1.2.0')
    expect(deprecationWarning('shop', { entry: 'manifest', name: 'forms', in: '1.1.0', experimental: true })).toBe('The shop plugin uses the manifest part "forms", deprecated since SHADE 1.1.0. It keeps working until at least SHADE 1.2.0.')
    expect(contractProblems(gone(false), { manifest: {} }, '1.2.0')).toEqual([
      'manifest: forms was removed in 1.2.0, before 2.0.0: a deprecated name keeps working for at least one minor version',
      'manifest: forms was removed in 1.2.0: from SHADE 1.0 a name is removed only in a major version'
    ])
  })

  it('refuses an experimental flag that is not true', () => {
    const odd = { entries: { manifest: { forms: { since: '0.1.0', kind: 'part', experimental: 'yes' } } }, releases: {} } as unknown as SdkContract
    expect(contractProblems(odd, { manifest: { forms: { kind: 'part' } } }, '0.1.0')).toEqual(['manifest: forms\'s experimental is "yes": it is true or left out'])
  })

  it('lists them in the changelog under the version that added them', () => {
    expect(changelogOf(contract)).toContain(['### Experimental (may change in a minor version)', '', '- manifest: `consent`, `forms`, `sandbox`'].join('\n'))
  })
})

describe('the changelog', () => {
  it('lists per version, newest first, what was added, deprecated and removed, with the release notes', () => {
    const log = changelogOf({
      entries: {
        [SERVER]: {
          listEntries: { since: '0.1.0', kind: 'value', deprecated: { in: '0.2.0', use: 'findEntries' }, removed: '0.3.0' },
          findEntries: { since: '0.2.0', kind: 'value' },
          Entry: { since: '0.1.0', kind: 'type' }
        }
      },
      releases: { '0.2.0': { date: '2026-11-02', notes: ['Entries are found, not listed.'] } }
    })
    expect(log).toContain([
      '## 0.3.0 (not released yet)', '', '### Removed', '', `- ${SERVER}: \`listEntries\``, '',
      '## 0.2.0 (2026-11-02)', '', '- Entries are found, not listed.', '', '### Added', '', `- ${SERVER} (values): \`findEntries\``, '',
      '### Deprecated', '', `- ${SERVER}: \`listEntries\`, use \`findEntries\`. Kept until at least 0.3.0.`, '',
      '## 0.1.0 (not released yet)', '', '### Added', '', `- ${SERVER} (types): \`Entry\``, `- ${SERVER} (values): \`listEntries\``, ''
    ].join('\n'))
  })
})

describe('the contract against the last release’s (decision 0009 point 6)', () => {
  it('knows the last release by its date, and none before the first', () => {
    expect(lastRelease(contract())).toBeNull()
    expect(lastRelease({ ...contract(), releases: { '0.1.0': { date: null, notes: [] } } })).toBeNull()
    expect(lastRelease(contract({}, ['0.1.0', '0.10.0', '0.2.0']))).toBe('0.10.0')
  })

  it('refuses a released name dropped from the contract, or its kind or version changed; deprecating and removing it is the contract test’s', () => {
    const released = contract({ Entry: { since: '0.1.0', kind: 'type' } }, ['0.1.0'])
    expect(releasedContractProblems(released, released)).toEqual([])
    // Added, deprecated, removed: all kept in the contract, so the contract test judges them.
    expect(releasedContractProblems(released, contract({
      Entry: { since: '0.1.0', kind: 'type', deprecated: { in: '0.2.0', use: 'Item' } },
      Item: { since: '0.2.0', kind: 'type' }
    }, ['0.1.0']))).toEqual([])
    // Dropped from the contract with the code, which the contract test can no longer see.
    expect(releasedContractProblems(released, contract({}, ['0.1.0']))).toEqual([`${SERVER}: Entry was in SHADE 0.1.0's contract and is gone from contract.json: keep it, deprecated or removed (decision 0009)`])
    expect(releasedContractProblems(released, { entries: {}, releases: released.releases })).toEqual([
      `${SERVER}: Entry was in SHADE 0.1.0's contract and is gone from contract.json: keep it, deprecated or removed (decision 0009)`,
      `${SERVER}: listEntries was in SHADE 0.1.0's contract and is gone from contract.json: keep it, deprecated or removed (decision 0009)`
    ])
    expect(releasedContractProblems(released, contract({ Entry: { since: '0.2.0', kind: 'value' } }, ['0.1.0']))).toEqual([
      `${SERVER}: Entry was a type since 0.1.0 in SHADE 0.1.0's contract, now a value since 0.2.0`
    ])
  })
})
