import { normalizeUuid } from '../service-helpers.ts'

/**
 * Ids of the two sides of the wall (AC1b), as distinct types: a team member's id and an account's id are both UUID
 * strings, and passing one where the other belongs is a mistake the compiler can see. Table columns carry them
 * (`id().$type<AccountId>()`), so an id read from a row already has its type; one that comes from outside is checked
 * with `toTeamMemberId`, `toAccountId` and the like. A brand is only a type: nothing is added to the string.
 */
declare const brand: unique symbol
type Brand<Name extends string> = string & { readonly [brand]: Name }

/** A team member's id (`team_members.id`). */
export type TeamMemberId = Brand<'TeamMemberId'>
/** An account's id (`accounts.id`). */
export type AccountId = Brand<'AccountId'>
/** A team group's id (`team_groups.id`): a group of team members, never of accounts. */
export type GroupId = Brand<'GroupId'>
/** An organisation's id (`organisations.id` in the accounts module): a company, club or school accounts belong to (decision 0009). */
export type OrganisationId = Brand<'OrganisationId'>

/** The id lowercased, or null when it is not a UUID. */
export const parseId = (value: unknown): string | null => typeof value === 'string' ? normalizeUuid(value) : null

export const toTeamMemberId = (value: unknown): TeamMemberId | null => parseId(value) as TeamMemberId | null
export const toAccountId = (value: unknown): AccountId | null => parseId(value) as AccountId | null
export const toGroupId = (value: unknown): GroupId | null => parseId(value) as GroupId | null
export const toOrganisationId = (value: unknown): OrganisationId | null => parseId(value) as OrganisationId | null
