import { describe, expect, it } from 'vitest'
import { toAccountId, toGroupId, toOrganisationId, toTeamMemberId, type AccountId, type TeamMemberId } from '../../../kernel/identity/ids.ts'

const UUID = '3F2504E0-4F89-41D3-9A0C-0305E82C3301'

describe('the ids of the two sides', () => {
  it('parse a UUID, lowercased, and nothing else', () => {
    for (const parse of [toTeamMemberId, toAccountId, toGroupId, toOrganisationId]) {
      expect(parse(UUID)).toBe(UUID.toLowerCase())
      expect(parse('not-an-id')).toBeNull()
      expect(parse(undefined)).toBeNull()
      expect(parse(42)).toBeNull()
    }
  })

  it('are kept apart by the compiler: a team member id is not an account id', () => {
    const takesAccount = (id: AccountId) => id
    const member = toTeamMemberId(UUID) as TeamMemberId
    // @ts-expect-error a team member's id where an account's belongs
    takesAccount(member)
    // @ts-expect-error a plain string where an account's id belongs
    takesAccount(UUID)
    expect(takesAccount(toAccountId(UUID)!)).toBe(UUID.toLowerCase())
  })
})
