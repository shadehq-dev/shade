import { describe, expect, it } from 'vitest'
import { checkWords, wordsIn } from '../../scripts/words.mjs'

describe('the word check (AC1b)', () => {
  it('keeps "user" off the team side, except Better Auth\'s own and a user agent', () => {
    expect(wordsIn('shade/modules/team/team/server/team.ts', 'const user = 1')).toHaveLength(1)
    expect(wordsIn('apps/admin/app/pages/x.vue', '// the users of the admin')).toHaveLength(1)
    expect(wordsIn('shade/modules/team/team/server/auth.ts', 'const id = created.user.id')).toEqual([])
    expect(wordsIn('shade/modules/team/team/server/team.ts', 'const id = created.user.id')).toHaveLength(1)
    expect(wordsIn('apps/admin/app/pages/x.vue', 'icon: \'i-lucide-user-round\' // the user agent')).toEqual([])
    expect(wordsIn('shade/modules/team/team/server/team.ts', 'const user = 1 // words-ok: a test')).toEqual([])
    expect(wordsIn('shade/modules/accounts/accounts/server/accounts.ts', 'const user = 1')).toEqual([])
  })

  it('keeps "group" off the accounts side, except a menu group', () => {
    expect(wordsIn('shade/modules/accounts/accounts/server/roles.ts', '// the group of an account')).toHaveLength(1)
    expect(wordsIn('shade/modules/accounts/accounts/admin/nav.ts', '{ area: \'settings\', group: \'accounts\' }')).toEqual([])
    expect(wordsIn('shade/modules/team/team/server/groups.ts', '// the group of a team member')).toEqual([])
  })

  it('never lets "member" stand bare in English texts', () => {
    expect(wordsIn('shade/features/x/admin/locales/en.json', '  "a": "A member may do this"')).toHaveLength(1)
    expect(wordsIn('shade/features/x/admin/locales/en.json', '  "a": "A team member or an organisation member"')).toEqual([])
    expect(wordsIn('shade/features/x/admin/locales/en.json', '  "member": "{member} may do this"')).toEqual([])
    expect(wordsIn('shade/features/x/admin/locales/nl.json', '  "a": "A member"')).toEqual([])
    // An organisation's places (decision 0009): the place's own name, and the three named together.
    expect(wordsIn('shade/features/x/admin/locales/en.json', '  "member": "Member"')).toEqual([])
    expect(wordsIn('shade/features/x/admin/locales/en.json', '  "a": "The place it gives (owner, manager or member)"')).toEqual([])
    expect(wordsIn('shade/features/x/admin/locales/en.json', '  "member": "Member removed"')).toHaveLength(1)
  })

  it('finds nothing in the repository as it is', () => {
    expect(checkWords()).toEqual([])
  })
})
