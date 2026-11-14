import { boolean, jsonb, pgEnum, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { TeamRole, Via } from '../actor.ts'
import type { EntryLimits, FieldRules } from '../permissions.ts'
import { createdAt, enumValues, id, updatedAt } from '../db/columns.ts'

/*
 * Who can act in SHADE, as the kernel knows it (decision 0004): the team's table, their roles and the surfaces a
 * call comes through. What an actor is (`kernel/actor.ts`) is stored here, so every part may refer to a team member
 * (audit's actor, a version's author) without using the team part. Signing in, tokens and managing team members stay
 * in the team part (features/team), with Better Auth's tables.
 */

export const roleEnum = pgEnum('role', enumValues(TeamRole))
export const viaEnum = pgEnum('via', enumValues(Via))

/**
 * Custom roles (decision 0006): a named set of actions an admin chose on the Roles screen. An editor with one has
 * exactly these actions instead of the editor defaults.
 */
export const customRoles = pgTable('custom_roles', {
  /** `blog-editor`. */
  key: text('key').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  actions: jsonb('actions').$type<string[]>().notNull().default([]),
  /**
   * Plugin roles: the plugin that declares the role in its manifest (`permissions.roles`), whose key is then
   * `<plugin>.<role>`; null for a role an admin made. Its actions are only the plugin's own.
   */
  plugin: text('plugin'),
  /** A plugin role's actions it always holds (its manifest's `required`): an admin can't remove them. */
  required: jsonb('required').$type<string[]>().notNull().default([]),
  /** A plugin role's roles (full keys) whose members a holder may manage on the Team screen, as the manifest says. */
  manages: jsonb('manages').$type<string[]>().notNull().default([]),
  /**
   * A plugin role's default actions as last declared (its manifest's `actions`): an update adds the ones it newly
   * declares, and never puts back one an admin took off.
   */
  declared: jsonb('declared').$type<string[]>().notNull().default([]),
  /**
   * Its field rules (decision 0006 point 16): per collection slug, the top-level fields that are read only or hidden; a
   * field not listed follows the collection's own permission. Always `{}` for a plugin's role.
   */
  fieldRules: jsonb('field_rules').$type<FieldRules>().notNull().default({}),
  /**
   * Its entry limits (decision 0006 point 17): per collection slug, `group` (entries sharing a group with the member, and
   * their own) or `own` (only those they created) for editing, deleting and publishing; a collection not listed is
   * unlimited. Always `{}` for a plugin's role.
   */
  entryLimits: jsonb('entry_limits').$type<EntryLimits>().notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})

export const teamMembers = pgTable('team_members', {
  id: id(),
  /** Stored lowercase (normalised by the `CreateUserInput` schema). */
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  role: roleEnum('role').notNull(),
  /** Editors only: a custom role whose actions replace the editor defaults (decision 0006). */
  customRole: text('custom_role').references(() => customRoles.key, { onDelete: 'restrict', onUpdate: 'cascade' }),
  active: boolean('active').notNull().default(true),
  /**
   * Plugin roles: deactivated because their plugin's role went with the plugin. They stay unable to sign in until an
   * admin gives them a role (the editor defaults chosen on purpose count) in the request that reactivates them.
   */
  needsRole: boolean('needs_role').notNull().default(false),
  /** Better Auth: verified email address. Editors are created by admins, so this starts false and is informational. */
  emailVerified: boolean('email_verified').notNull().default(false),
  /** Better Auth: avatar URL (unused by the admin so far). */
  image: text('image'),
  /** Better Auth two-factor plugin: true once the editor confirmed their authenticator app. */
  twoFactorEnabled: boolean('two_factor_enabled').notNull().default(false),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  /** The admin language the editor chose (`en`, `nl`); emails to them use it. Null until they choose. */
  locale: text('locale'),
  createdAt: createdAt(),
  updatedAt: updatedAt()
})
