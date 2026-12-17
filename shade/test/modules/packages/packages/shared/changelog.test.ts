import { describe, expect, it } from 'vitest'
import { changelogBetween, ModuleChangelog } from '../../../../../modules/packages/packages/shared/changelog.ts'

/*
 * A module's changelog on the install screen (batch UP1): the versions after the installed one, up to the new one.
 */

const changelog = [
  { version: '1.3.0', notes: 'Too new.' },
  { version: '1.2.0', notes: 'Gift cards.' },
  { version: '1.1.0', notes: 'Coupons.' },
  { version: '1.0.0', notes: 'The first.' }
]

describe('a module\'s changelog between two versions', () => {
  it('keeps the versions after the installed one, up to the new one, newest first', () => {
    expect(changelogBetween(changelog, '1.0.0', '1.2.0').map(entry => entry.version)).toEqual(['1.2.0', '1.1.0'])
    // As written in any order.
    expect(changelogBetween([...changelog].reverse(), '1.0.0', '1.2.0').map(entry => entry.version)).toEqual(['1.2.0', '1.1.0'])
    // A pre-release comes before its release.
    expect(changelogBetween([{ version: '1.2.0-beta.1', notes: 'Beta.' }], '1.1.0', '1.2.0')).toHaveLength(1)
  })

  it('shows nothing for a new install, a package without a changelog, or a version with build metadata', () => {
    expect(changelogBetween(changelog, null, '1.2.0')).toEqual([])
    expect(changelogBetween(undefined, '1.0.0', '1.2.0')).toEqual([])
    expect(changelogBetween(changelog, '1.0.0', '1.2.0+abc')).toEqual([])
  })

  it('takes at most 30 versions with short notes, each a version', () => {
    expect(ModuleChangelog.safeParse(Array.from({ length: 31 }, (_, index) => ({ version: `1.0.${index}`, notes: '' }))).success).toBe(false)
    expect(ModuleChangelog.safeParse([{ version: 'next', notes: '' }]).success).toBe(false)
    expect(ModuleChangelog.safeParse([{ version: '1.0.0', notes: 'x'.repeat(4001) }]).success).toBe(false)
  })
})
