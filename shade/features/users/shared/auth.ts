import * as z from 'zod'
import { Id, ListQuery, Timestamp } from '../../../platform/common'

export const Role = z.enum(['admin', 'editor', 'ai'])
export type Role = z.infer<typeof Role>

/** Which surface a call came through. Stored on audit entries. */
export const Via = z.enum(['admin', 'api', 'mcp', 'cli'])
export type Via = z.infer<typeof Via>

const Email = z.email().max(254).transform(value => value.trim().toLowerCase())
/** Minimum 12 characters; no composition rules (NIST 800-63B). */
export const Password = z.string().min(12, 'At least 12 characters').max(256)

/** "Forgot your password": the address to send a reset link to. */
export const ForgotPasswordInput = z.object({ email: Email })
export type ForgotPasswordInput = z.infer<typeof ForgotPasswordInput>

/** Setting a password with an emailed link (reset or invitation). */
export const ResetPasswordInput = z.object({ token: z.string().min(20).max(200), newPassword: Password })
export type ResetPasswordInput = z.infer<typeof ResetPasswordInput>

/** Changing one's own name (decision 17). */
export const UpdateOwnProfileInput = z.object({ name: z.string().trim().min(1).max(120) })
export type UpdateOwnProfileInput = z.infer<typeof UpdateOwnProfileInput>

/** Asking to change one's own email (decision 17): the new address gets a link to confirm it. */
export const RequestEmailChangeInput = z.object({ email: Email, currentPassword: z.string().min(1).max(200) })
export type RequestEmailChangeInput = z.infer<typeof RequestEmailChangeInput>

/** Confirming an email change with the emailed link. */
export const ConfirmEmailChangeInput = z.object({ token: z.string().min(20).max(200) })
export type ConfirmEmailChangeInput = z.infer<typeof ConfirmEmailChangeInput>

/** The admin's languages (decision 0019). */
export const AdminLocale = z.enum(['en', 'nl'])
export type AdminLocale = z.infer<typeof AdminLocale>

/** Saves the signed-in editor's admin language, so emails to them use it. */
export const SetOwnLocaleInput = z.object({ locale: AdminLocale })
export type SetOwnLocaleInput = z.infer<typeof SetOwnLocaleInput>

/** A user as returned by the API. Never includes the password hash. */
/** A custom role's key (decision 0036): `blog-editor`. */
export const RoleKey = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, 'Use lowercase letters, digits and dashes').min(2).max(40)

export const User = z.object({
  id: Id,
  email: z.string(),
  name: z.string(),
  role: Role,
  /**
   * Editors only: their custom role (decision 0036), whose actions replace the editor defaults. `actions` lets the
   * admin check permissions for the signed-in user (`useCan`).
   */
  customRole: z.object({ key: RoleKey, name: z.string(), actions: z.array(z.string()) }).nullable(),
  active: z.boolean(),
  /** Signs in with a code from an authenticator app after the password. */
  twoFactorEnabled: z.boolean(),
  lastLoginAt: Timestamp.nullable(),
  /** The admin language they chose; null until they switch once. */
  locale: AdminLocale.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp
})
export type User = z.infer<typeof User>

/** The authenticated principal performing a call. Carried in `ServiceContext.actor`. */
/**
 * What a data token may do per collection (decision 0041): `read`, or `write` (also create, update, delete and
 * publish). Keys are collection slugs.
 */
export const TokenGrants = z.record(z.string().regex(/^[a-z][a-z0-9-]*$/).max(100), z.enum(['read', 'write']))
export type TokenGrants = z.infer<typeof TokenGrants>

export const Actor = z.object({
  id: Id,
  role: Role,
  name: z.string(),
  /** An editor's custom role key (decision 0036): `can` then checks that role's actions instead of the editor's. */
  customRole: RoleKey.nullish(),
  /** Set for a read API token: only `….read` actions are allowed, whatever the owner's role (`can`). */
  readOnly: z.literal(true).optional(),
  /** Set for a build API token (with `readOnly`): it may also report builds (`deploy.report`), nothing else. */
  build: z.literal(true).optional(),
  /** Set for a data token (decision 0041): only these collections, with this access, within the owner's role. */
  grants: TokenGrants.optional()
})
export type Actor = z.infer<typeof Actor>

export const CreateUserInput = z.object({
  email: Email,
  name: z.string().trim().min(1).max(120),
  role: Role,
  /** Optional: ai users and invite-style accounts have no password (API tokens only). */
  password: Password.optional(),
  /** Email an invitation to choose a password right away (decision 16). Only without a password, not for AI users. */
  invite: z.boolean().optional(),
  /** Editors only: a custom role (decision 0036). */
  customRole: RoleKey.nullable().optional()
})
export type CreateUserInput = z.infer<typeof CreateUserInput>

export const UpdateUserInput = z.object({
  email: Email.optional(),
  name: z.string().trim().min(1).max(120).optional(),
  role: Role.optional(),
  /** Editors only: a custom role, or `null` for the editor defaults (decision 0036). */
  customRole: RoleKey.nullable().optional(),
  active: z.boolean().optional()
})
export type UpdateUserInput = z.infer<typeof UpdateUserInput>

/** Query of `GET /api/users`: the list query plus an optional role filter (the Users page tabs). */
export const UserListQuery = ListQuery.extend({
  role: Role.optional()
})
export type UserListQuery = z.infer<typeof UserListQuery>

export const LoginInput = z.object({
  email: Email,
  password: z.string().min(1, 'Required').max(256)
})
export type LoginInput = z.infer<typeof LoginInput>

export const ChangePasswordInput = z.object({
  /** Required when changing your own password. */
  currentPassword: z.string().max(256).optional(),
  newPassword: Password,
  /** Admins may set another user's password; omit for your own. */
  userId: Id.optional()
})
export type ChangePasswordInput = z.infer<typeof ChangePasswordInput>

/**
 * `read`: public read API. `build`: the site builder, the read API plus reporting builds (`deploy.report`).
 * `mcp`: MCP endpoint (ai-role users only). `data`: the data API for its collections (decision 0041).
 */
export const ApiTokenScope = z.enum(['read', 'mcp', 'data', 'build'])
export type ApiTokenScope = z.infer<typeof ApiTokenScope>

export const ApiToken = z.object({
  id: Id,
  userId: Id,
  name: z.string(),
  /** First characters of the raw token, shown in the UI to recognise it (e.g. `shd_3fa9c1`). */
  prefix: z.string(),
  scope: ApiTokenScope,
  /** A data token's collections and access; empty for other scopes. */
  grants: TokenGrants,
  lastUsedAt: Timestamp.nullable(),
  expiresAt: Timestamp.nullable(),
  createdAt: Timestamp
})
export type ApiToken = z.infer<typeof ApiToken>

export const CreateApiTokenInput = z.object({
  name: z.string().trim().min(1).max(80),
  scope: ApiTokenScope,
  /** User the token acts as. Defaults to the caller. `mcp` tokens must belong to an ai-role user. */
  userId: Id.optional(),
  /** `null` = never expires. */
  expiresAt: Timestamp.nullable().default(null),
  /** Required for `data` tokens, not allowed for the others. */
  grants: TokenGrants.default({})
})
export type CreateApiTokenInput = z.infer<typeof CreateApiTokenInput>

/** Returned once by `createApiToken`. The raw token is never retrievable again. */
export interface CreatedApiToken {
  token: ApiToken
  raw: string
}

/**
 * Answer of `POST /api/auth/login`: the signed-in user, or — for editors with two-factor — a request for the code
 * (`POST /api/auth/two-factor`), with a short-lived cookie that remembers the password step.
 */
export const LoginResponse = z.union([
  z.object({ twoFactorRequired: z.literal(false), user: User }),
  z.object({ twoFactorRequired: z.literal(true) })
])
export type LoginResponse = z.infer<typeof LoginResponse>

/** The second sign-in step: a 6-digit code from the app, or one of the backup codes. */
export const TwoFactorCodeInput = z.object({
  code: z.string().trim().min(6).max(32),
  /** The code is a backup code (each works once). */
  backup: z.boolean().default(false),
  /** Skip the code on this browser for 30 days. */
  trustDevice: z.boolean().default(false)
})
export type TwoFactorCodeInput = z.input<typeof TwoFactorCodeInput>

/** Confirms a sensitive change (turning two-factor on or off) with the current password. */
export const PasswordConfirmInput = z.object({ password: z.string().min(1, 'Required').max(256) })
export type PasswordConfirmInput = z.infer<typeof PasswordConfirmInput>

/** First step of setting up two-factor: the `otpauth://` link for the app (shown as a QR code) and backup codes. */
export const TwoFactorSetup = z.object({ totpURI: z.string(), backupCodes: z.array(z.string()) })
export type TwoFactorSetup = z.infer<typeof TwoFactorSetup>
