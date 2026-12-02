import { boolean, jsonb, pgEnum, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { TeamRole, Via } from '../actor.ts'
import type { Grant } from '../permissions.ts'
import { createdAt, enumValues, id, updatedAt } from '../db/columns.ts'

/*
 * Who can act in SHADE, as the kernel knows it (decision 0003): the team's table, their roles and the surfaces a
 * call comes through. What an actor is (`kernel/actor.ts`) is stored here, so every part may refer to a team member
 * (audit's actor, a version's author) without using the team part. Signing in, tokens and managing team members stay
 * in the team part (features/team), with Better Auth's tables (its own copy of a member, `team_logins`, among them).
 */

export const roleEnum = pgEnum('role', enumValues(TeamRole))
export const viaEnum = pgEnum('via', enumValues(Via))

/**
 * Custom roles (decision 0010): a named set of grants (decision 0010 point 3), made by an admin on the Roles screen or
 * declared by a plugin. An editor with one holds exactly these grants instead of the editor defaults.
 */
export const teamRoles = pgTable('team_roles', {
  /** `blog-editor`. */
  key: text('key').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  /**
   * Its grants (decision 0010 point 2): each an action, with the conditions that narrow it: `fields` on a collection's
   * grants (field rules, decision 0010 point 18), `entries` on its update, delete and publish (entry limits, point 17),
   * `roles` on a plugin role's `team.roles.give` (the roles a holder gives and takes on the Team screen).
   */
  grants: jsonb('grants').$type<Grant[]>().notNull().default([]),
  /**
   * Plugin roles: the plugin that declares the role in its manifest (`permissions.roles`), whose key is then
   * `<plugin>.<role>`; null for a role an admin made. Its actions are only the plugin's own.
   */
  plugin: text('plugin'),
  /** A plugin role's actions it always holds (its manifest's `required`): an admin can't remove them. */
  required: jsonb('required').$type<string[]>().notNull().default([]),
  /**
   * A plugin role's default actions as last declared (its manifest's `actions`): an update adds the ones it newly
   * declares, and never puts back one an admin took off.
   */
  declared: jsonb('declared').$type<string[]>().notNull().default([]),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})

export const teamMembers = pgTable('team_members', {
  id: id(),
  /** Stored lowercase (normalised by the `CreateAccountInput` schema). */
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  role: roleEnum('role').notNull(),
  /** Editors only: a custom role whose actions replace the editor defaults (decision 0010). */
  customRole: text('custom_role').references(() => teamRoles.key, { onDelete: 'restrict', onUpdate: 'cascade' }),
  active: boolean('active').notNull().default(true),
  /**
   * Plugin roles: deactivated because their plugin's role went with the plugin. They stay unable to sign in until an
   * admin gives them a role (the editor defaults chosen on purpose count) in the request that reactivates them.
   */
  needsRole: boolean('needs_role').notNull().default(false),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  /** The admin language the editor chose (`en`, `nl`); emails to them use it. Null until they choose. */
  locale: text('locale'),
  /** The theme they chose for their admin (`Theme`, features/team/shared/appearance.ts); null until they save one. */
  appearance: jsonb('appearance').$type<Record<string, unknown>>(),
  /** The admin pages they pinned under the Inbox, in order (paths; `features/team/shared/pinned-pages.ts`); empty until they pin one. */
  pinnedPages: jsonb('pinned_pages').$type<string[]>().notNull().default([]),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})
