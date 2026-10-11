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

/** A user as returned by the API. Never includes the password hash. */
export const User = z.object({
  id: Id,
  email: z.string(),
  name: z.string(),
  role: Role,
  active: z.boolean(),
  lastLoginAt: Timestamp.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp
})
export type User = z.infer<typeof User>

/** The authenticated principal performing a call. Carried in `ServiceContext.actor`. */
export const Actor = z.object({
  id: Id,
  role: Role,
  name: z.string()
})
export type Actor = z.infer<typeof Actor>

export const CreateUserInput = z.object({
  email: Email,
  name: z.string().trim().min(1).max(120),
  role: Role,
  /** Optional: ai users and invite-style accounts have no password (API tokens only). */
  password: Password.optional()
})
export type CreateUserInput = z.infer<typeof CreateUserInput>

export const UpdateUserInput = z.object({
  email: Email.optional(),
  name: z.string().trim().min(1).max(120).optional(),
  role: Role.optional(),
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

/** `read`: public read API (site builds). `mcp`: MCP endpoint (ai-role users only). */
export const ApiTokenScope = z.enum(['read', 'mcp'])
export type ApiTokenScope = z.infer<typeof ApiTokenScope>

export const ApiToken = z.object({
  id: Id,
  userId: Id,
  name: z.string(),
  /** First characters of the raw token, shown in the UI to recognise it (e.g. `vsl_3fa9c1`). */
  prefix: z.string(),
  scope: ApiTokenScope,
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
  expiresAt: Timestamp.nullable().default(null)
})
export type CreateApiTokenInput = z.infer<typeof CreateApiTokenInput>

/** Returned once by `createApiToken`. The raw token is never retrievable again. */
export interface CreatedApiToken {
  token: ApiToken
  raw: string
}
