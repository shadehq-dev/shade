import { sql } from 'drizzle-orm'
import { check, index, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'
import { createdAt, id, updatedAt } from '../../../kernel/db/columns.ts'
import { teamMembers } from '../../../modules/team/team/server/index.ts'
import type { OrganisationId } from '../../../kernel/identity/ids.ts'
import { accounts } from './accounts.sql.ts'

/*
 * Organisations (decision 0009): accounts bundled together, a customer company, club or school of the instance's business.
 * Never a tenant: it has a name and members, nothing of its own outside modules' tables.
 */

/** An organisation: a name, and the accounts that belong to it (`organisation_members`). */
export const organisations = pgTable('organisations', {
  id: id().$type<OrganisationId>(),
  name: text('name').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})

/**
 * Who belongs to an organisation, and their place in it (decision 0009 point 23): `owner`, `manager` or `member`, shown as
 * the Membership. An organisation with members always has an owner. Personal data of the account: found, exported and
 * erased with it. `created_at` is when they joined: the longest-standing manager, else member, becomes owner when the
 * last owner's account goes.
 */
export const organisationMembers = pgTable('organisation_members', {
  id: id(),
  organisationId: uuid('organisation_id').$type<OrganisationId>().notNull().references(() => organisations.id, { onDelete: 'cascade' }),
  accountId: uuid('account_id').notNull().references(() => accounts.id, { onDelete: 'cascade' }),
  rank: text('rank', { enum: ['owner', 'manager', 'member'] }).notNull(),
  createdAt: createdAt()
}, t => [
  unique('organisation_members_organisation_account_key').on(t.organisationId, t.accountId),
  check('organisation_members_rank_check', sql`${t.rank} in ('owner', 'manager', 'member')`),
  index('organisation_members_account_id_idx').on(t.accountId)
])

/**
 * An invitation to join (decision 0009 point 24): an address and the Membership it gives, valid for 7 days. Its link is a
 * signed link of core's (`organisation-invite`, the invite's id as its subject). One open invite per address and
 * organisation: inviting again replaces it, and its old link stops working.
 */
export const organisationInvites = pgTable('organisation_invites', {
  id: id(),
  organisationId: uuid('organisation_id').$type<OrganisationId>().notNull().references(() => organisations.id, { onDelete: 'cascade' }),
  /** Stored lowercase. */
  email: text('email').notNull(),
  rank: text('rank', { enum: ['owner', 'manager', 'member'] }).notNull(),
  /** The account who invited (null when the team did, or that account is gone). */
  invitedByAccount: uuid('invited_by_account').references(() => accounts.id, { onDelete: 'set null' }),
  /** The team member who invited (null when an account did, or the team member was deleted). */
  invitedByTeamMember: uuid('invited_by_team_member').references(() => teamMembers.id, { onDelete: 'set null' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: createdAt()
}, t => [
  unique('organisation_invites_organisation_email_key').on(t.organisationId, t.email),
  check('organisation_invites_rank_check', sql`${t.rank} in ('owner', 'manager', 'member')`),
  index('organisation_invites_email_idx').on(t.email)
])
