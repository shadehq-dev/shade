import * as z from 'zod'
import { Id, ListQuery, Timestamp } from '../../../../kernel/common.ts'

/*
 * Organisations (decision 0009): accounts bundled together, a customer company, club or school. Its members have a place in
 * it, the Membership: owner, manager or member, in that rank. Never a tenant: no admin, settings or content of its own.
 */

/** The places in an organisation, highest first (decision 0009 point 23). */
export const ORGANISATION_RANKS = ['owner', 'manager', 'member'] as const
export const OrganisationRank = z.enum(ORGANISATION_RANKS)
export type OrganisationRank = z.infer<typeof OrganisationRank>

/** How long an invitation works (decision 0009 point 24). */
export const ORGANISATION_INVITE_DAYS = 7

export const OrganisationName = z.string().trim().min(1).max(120)
/** An address as an invitation takes it: trimmed and lowercase. */
const InviteEmail = z.string().trim().toLowerCase().max(320).pipe(z.email())

/** One member, as the team and the organisation's owners and managers see them. */
export const OrganisationMember = z.object({
  accountId: Id,
  name: z.string(),
  /** Only for the team and for the organisation's owners and managers. */
  email: z.string().nullable(),
  rank: OrganisationRank,
  /** When they joined. */
  since: Timestamp
})
export type OrganisationMember = z.infer<typeof OrganisationMember>

/** An invitation that has not been accepted yet. */
export const OrganisationInvite = z.object({
  id: Id,
  email: z.string(),
  rank: OrganisationRank,
  expiresAt: Timestamp,
  /** True once its 7 days are over: it no longer works, and can be sent again. */
  expired: z.boolean(),
  createdAt: Timestamp
})
export type OrganisationInvite = z.infer<typeof OrganisationInvite>

/** An organisation in the team's list. */
export const OrganisationSummary = z.object({
  id: Id,
  name: z.string(),
  members: z.number().int(),
  createdAt: Timestamp
})
export type OrganisationSummary = z.infer<typeof OrganisationSummary>

/** One organisation with its members and open invitations. */
export const Organisation = z.object({
  id: Id,
  name: z.string(),
  createdAt: Timestamp,
  /** The page asked for (RS5i: the view no longer returns every member and invite); `membersTotal` says how many there are. */
  members: z.array(OrganisationMember),
  membersTotal: z.number().int(),
  /** Empty for a member: only owners, managers and the team see them. */
  invites: z.array(OrganisationInvite),
  invitesTotal: z.number().int()
})
export type Organisation = z.infer<typeof Organisation>

/** The page of one organisation's members and invitations (RS5i): each its own page, the first 100 by default. */
export const OrganisationViewQuery = z.object({
  membersPage: z.coerce.number().int().min(1).default(1),
  membersPerPage: z.coerce.number().int().min(1).max(100).default(100),
  invitesPage: z.coerce.number().int().min(1).default(1),
  invitesPerPage: z.coerce.number().int().min(1).max(100).default(100)
})
export type OrganisationViewQuery = z.infer<typeof OrganisationViewQuery>

/** An organisation the signed-in account belongs to, with their own place in it. */
export const MyOrganisation = z.object({
  id: Id,
  name: z.string(),
  rank: OrganisationRank,
  since: Timestamp
})
export type MyOrganisation = z.infer<typeof MyOrganisation>

/** The signed-in account's view of one organisation: their own place, and what that place lets them see. */
export const MyOrganisationView = Organisation.extend({ rank: OrganisationRank })
export type MyOrganisationView = z.infer<typeof MyOrganisationView>

export const OrganisationListQuery = ListQuery.pick({ page: true, perPage: true, search: true })
export type OrganisationListQuery = z.infer<typeof OrganisationListQuery>

/** An account starts an organisation from the site (when the team allows it): they become its owner. */
export const CreateOrganisationInput = z.strictObject({ name: OrganisationName })
export type CreateOrganisationInput = z.infer<typeof CreateOrganisationInput>

/**
 * The team starts an organisation, naming its first owner by address: an account with that confirmed address becomes
 * owner at once, else they are invited as owner.
 */
export const TeamCreateOrganisationInput = z.strictObject({ name: OrganisationName, owner: InviteEmail })
export type TeamCreateOrganisationInput = z.infer<typeof TeamCreateOrganisationInput>

export const RenameOrganisationInput = z.strictObject({ name: OrganisationName })
export type RenameOrganisationInput = z.infer<typeof RenameOrganisationInput>

/** An invitation: an address and the Membership it gives (a manager invites members only). */
export const InviteToOrganisationInput = z.strictObject({ email: InviteEmail, rank: OrganisationRank.default('member') })
export type InviteToOrganisationInput = z.input<typeof InviteToOrganisationInput>

export const ChangeMembershipInput = z.strictObject({ rank: OrganisationRank })
export type ChangeMembershipInput = z.infer<typeof ChangeMembershipInput>

/** What deleting an organisation takes with it, by kind (its members and invitations, and what modules keep for it). */
export const OrganisationKept = z.object({
  kinds: z.array(z.object({ key: z.string(), label: z.string(), count: z.number().int() }))
})
export type OrganisationKept = z.infer<typeof OrganisationKept>

/** A module's role per organisation that the caller's Membership may give there (decision 0009 point 25). */
export const OrganisationRoleOption = z.object({
  /** As stored: `<module>:<role>`. */
  role: z.string(),
  plugin: z.string(),
  name: z.string(),
  /** What it lets its members do on the site, as `<module>.<ability>`. */
  abilities: z.array(z.string()),
  /** The lowest Membership that gives it: `owner`, or `manager` for owners and managers. */
  givenByRank: z.enum(['owner', 'manager'])
})
export type OrganisationRoleOption = z.infer<typeof OrganisationRoleOption>

/** The roles an owner or manager may give in their organisation, and which of them each member has. */
export const OrganisationRoles = z.object({
  options: z.array(OrganisationRoleOption),
  members: z.array(z.object({ accountId: Id, roles: z.array(z.string()) }))
})
export type OrganisationRoles = z.infer<typeof OrganisationRoles>

/** Giving (or taking, `take: true`) one of those roles to a member of the organisation. */
export const ChangeOrganisationRoleInput = z.strictObject({ account: Id, role: z.string().min(1).max(200), take: z.boolean().optional() })
export type ChangeOrganisationRoleInput = z.infer<typeof ChangeOrganisationRoleInput>
