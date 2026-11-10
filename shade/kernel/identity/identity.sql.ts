import { boolean, jsonb, pgEnum, pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { TeamRole, Via } from '../actor.ts'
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
