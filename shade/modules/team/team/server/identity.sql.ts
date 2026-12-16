import { boolean, jsonb, pgEnum, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { TeamRole } from '../../../../kernel/actor.ts'
import type { Grant } from '../../../../kernel/permissions.ts'
import { createdAt, enumValues, id, updatedAt } from '../../../../kernel/db/columns.ts'

/*
 * The team's two tables (decision 0003, point 20.2): since RS9b they live here, in the team's own `*.sql.ts`, not in
 * the kernel's `kernel/identity/identity.sql.ts` (which keeps the id types and the `via` enum). Every other part
 * holds a foreign key to a team member through the team's front door (`server/index.ts`); only the team's services
 * read, write or join them, and the kernel's own `*.sql.ts` files do so through the same door (KERNEL_TEAM_DOOR_USES
 * in scripts/architecture/map.ts).
 */

export const roleEnum = pgEnum('role', enumValues(TeamRole))

/**
 * Custom roles (decision 0010): a named set of grants (decision 0010 point 3), made by an admin on the Roles screen or
 * declared by a module. An editor with one holds exactly these grants instead of the editor defaults.
 */
export const teamRoles = pgTable('team_roles', {
  /** `blog-editor`. */
  key: text('key').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  /**
   * Its grants (decision 0010 point 2): each an action, with the conditions that narrow it: `fields` on a collection's
   * grants (field rules, decision 0010 point 18), `entries` on its update, delete and publish (entry limits, point 17),
   * `roles` on a module role's `team.roles.give` (the roles a holder gives and takes on the Team screen).
   */
  grants: jsonb('grants').$type<Grant[]>().notNull().default([]),
  /**
   * Module roles: the module that declares the role in its manifest (`permissions.roles`), whose key is then
   * `<module>.<role>`; null for a role an admin made. Its actions are only the module's own.
   */
  module: text('module'),
  /** A module role's actions it always holds (its manifest's `required`): an admin can't remove them. */
  required: jsonb('required').$type<string[]>().notNull().default([]),
  /**
   * A module role's default actions as last declared (its manifest's `actions`): an update adds the ones it newly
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
   * Module roles: deactivated because their module's role went with the module. They stay unable to sign in until an
   * admin gives them a role (the editor defaults chosen on purpose count) in the request that reactivates them.
   */
  needsRole: boolean('needs_role').notNull().default(false),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  /** The admin language the editor chose (`en`, `nl`); emails to them use it. Null until they choose. */
  locale: text('locale'),
  /** The theme they chose for their admin (`Theme`, modules/team/team/shared/appearance.ts); null until they save one. */
  appearance: jsonb('appearance').$type<Record<string, unknown>>(),
  /** The admin pages they pinned under the Inbox, in order (paths; `modules/team/team/shared/pinned-pages.ts`); empty until they pin one. */
  pinnedPages: jsonb('pinned_pages').$type<string[]>().notNull().default([]),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})
