import * as z from 'zod'
import { Actor, ApiTokenKind, CustomRoleKey, Role, RoleKey, TokenGrants, TeamRole, Via } from '../../../../kernel/actor.ts'
import { BaseUpdatedAt, Id, ListQuery, Timestamp } from '../../../../kernel/common.ts'

// Who performs a call is the kernel's (kernel/actor.ts); re-exported here, where team members and tokens are made.
export { Actor, CustomRoleKey, Role, RoleKey, TokenGrants, TeamRole, Via }

const Email = z.email().max(254).transform(value => value.trim().toLowerCase())
/** Minimum 12 characters; no composition rules (NIST 800-63B). */
export const Password = z.string().min(12, 'At least 12 characters').max(256)

/** "Forgot your password": the address to send a reset link to. */
export const ForgotPasswordInput = z.object({ email: Email })
export type ForgotPasswordInput = z.infer<typeof ForgotPasswordInput>

/** Setting a password with an emailed link (reset or invitation). */
export const ResetPasswordInput = z.object({ token: z.string().min(20).max(200), newPassword: Password })
export type ResetPasswordInput = z.infer<typeof ResetPasswordInput>

/**
 * A person's name. Never `package:…`: that is how a module acting as itself is named (decision 0011), and a person
 * could pass their work off as a module's in places that show the name.
 */
export const TeamMemberName = z.string().trim().min(1).max(120)
  .refine(name => !/^package\s*:/i.test(name), 'A name cannot start with "package:"')
  .refine(name => !/^program\s*:/i.test(name), 'A name cannot start with "program:"')

/** Changing one's own name (decision 17). */
export const UpdateOwnProfileInput = z.object({ name: TeamMemberName })
export type UpdateOwnProfileInput = z.infer<typeof UpdateOwnProfileInput>

/** Asking to change one's own email (decision 17): the new address gets a link to confirm it. */
export const RequestEmailChangeInput = z.object({ email: Email, currentPassword: z.string().min(1).max(200) })
export type RequestEmailChangeInput = z.infer<typeof RequestEmailChangeInput>

/** Confirming an email change with the emailed link. */
export const ConfirmEmailChangeInput = z.object({ token: z.string().min(20).max(200) })
export type ConfirmEmailChangeInput = z.infer<typeof ConfirmEmailChangeInput>

/** The admin's languages (decision 0017). */
export const AdminLocale = z.enum(['en', 'nl'])
export type AdminLocale = z.infer<typeof AdminLocale>

/** Saves the signed-in editor's admin language, so emails to them use it. */
export const SetOwnLocaleInput = z.object({ locale: AdminLocale })
export type SetOwnLocaleInput = z.infer<typeof SetOwnLocaleInput>

/** A team member as returned by the API. Never includes the password hash. */
export const TeamMember = z.object({
  id: Id,
  email: z.string(),
  name: z.string(),
  role: TeamRole,
  /**
   * Editors only: their custom role (decision 0010), whose grants replace the editor defaults (decision 0010 point 3).
   * `grants` lets the admin check permissions for the signed-in team member (`useCan`), hide and lock fields by their field
   * rules (`fields`) and show the Team screen to a holder of `team.roles.give`.
   */
  customRole: z.object({
    key: CustomRoleKey,
    name: z.string(),
    grants: z.array(z.object({
      action: z.string(),
      fields: z.record(z.string(), z.enum(['read', 'hidden'])).optional(),
      entries: z.enum(['own', 'group']).optional(),
      roles: z.array(CustomRoleKey).optional()
    })),
    /** A module's role: the module that declares it. */
    plugin: z.string().optional()
  }).nullable(),
  active: z.boolean(),
  /**
   * Module roles: deactivated because their module's role went; reactivating them needs a role in the same request.
   */
  needsRole: z.boolean(),
  /** Signs in with a code from an authenticator app after the password. */
  twoFactorEnabled: z.boolean(),
  lastLoginAt: Timestamp.nullable(),
  /** The admin language they chose; null until they switch once. */
  locale: AdminLocale.nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp
})
export type TeamMember = z.infer<typeof TeamMember>

/**
 * The signed-in team member, as `/api/auth/me` gives it: with the site's time zone (Settings), which the admin shows
 * every date and time in, whatever the browser's zone.
 */
export const CurrentTeamMember = TeamMember.extend({ siteTimeZone: z.string() })
export type CurrentTeamMember = z.infer<typeof CurrentTeamMember>

/**
 * The team's identity providers as the operator set them in the environment (decision 0009 point 10), for the Team
 * screen to show: read-only, never the client secrets. `redirectUri` is the address to register at the provider.
 */
export interface TeamOidcSettings {
  providers: Array<{ id: 'microsoft' | 'google' | 'keycloak', redirectUri: string }>
  domains: string[]
  required: boolean
}

export const CreateTeamMemberInput = z.object({
  email: Email,
  name: TeamMemberName,
  role: TeamRole,
  /** Optional: ai team members and invite-style accounts have no password (API tokens only). */
  password: Password.optional(),
  /** Email an invitation to choose a password right away (decision 16). Only without a password, not for AI team members. */
  invite: z.boolean().optional(),
  /** Editors only: a custom role (decision 0010). */
  customRole: CustomRoleKey.nullable().optional()
})
export type CreateTeamMemberInput = z.infer<typeof CreateTeamMemberInput>

/**
 * The owner's account on a fresh instance's first visit: the one-time code from the startup log, then the first
 * admin's name, address and password. Spaces and dashes in the code are left out, and it is read in capitals.
 */
export const OwnerSetupInput = z.object({
  code: z.string().max(64).transform(value => value.replace(/[\s-]/g, '').toUpperCase()).pipe(z.string().min(1)),
  email: Email,
  name: TeamMemberName,
  password: Password
})
export type OwnerSetupInput = z.input<typeof OwnerSetupInput>

export const UpdateTeamMemberInput = z.object({
  email: Email.optional(),
  name: TeamMemberName.optional(),
  role: TeamRole.optional(),
  /** Editors only: a custom role, or `null` for the editor defaults (decision 0010). */
  customRole: CustomRoleKey.nullable().optional(),
  active: z.boolean().optional(),
  /**
   * The member's `updatedAt` as the form read it: CONFLICT when someone else changed them since, so a stale form never
   * puts back what another admin changed (concurrency pass CP1). The form sends only the fields it changed.
   */
  baseUpdatedAt: BaseUpdatedAt
})
export type UpdateTeamMemberInput = z.infer<typeof UpdateTeamMemberInput>

/** Query of `GET /api/team`: the list query plus an optional role filter (the Team page tabs). */
export const TeamListQuery = ListQuery.extend({
  role: TeamRole.optional()
})
export type TeamListQuery = z.infer<typeof TeamListQuery>

export const LoginInput = z.object({
  email: Email,
  password: z.string().refine(value => value.length >= 1, { message: 'Required', params: { key: 'common.errors.required' } }).max(256)
})
export type LoginInput = z.infer<typeof LoginInput>

export const ChangePasswordInput = z.object({
  /** Required when changing your own password. */
  currentPassword: z.string().max(256).optional(),
  newPassword: Password,
  /** Admins may set another team member's password; omit for your own. */
  memberId: Id.optional()
})
export type ChangePasswordInput = z.infer<typeof ChangePasswordInput>

/**
 * `read`: public read API. `build`: the site builder, the read API plus reporting builds (`build.report`).
 * `mcp`: MCP endpoint (ai-role team members only). `data`: the data API for its collections (decision 0016).
 * `program`: one of the client's programs (decision 0006 point 2): made only when an admin approves the service, on the content
 * and data APIs, acting as the service with exactly the actions its declaration uses.
 * `automation`: a trusted script of an admin's (decision 0010 point 14), such as the workspace's `pnpm site:content`,
 * on the admin API with `Authorization: Bearer`: it acts as the admin who made it, with only the actions chosen for
 * it, never one that stays with people (the `in-person` class), and always expires.
 */
export { ApiTokenKind }

export const ApiToken = z.object({
  id: Id,
  teamMemberId: Id,
  name: z.string(),
  /** First characters of the raw token, shown in the UI to recognise it (e.g. `shd_3fa9c1`). */
  prefix: z.string(),
  kind: ApiTokenKind,
  /** A data token's collections and access; empty for other kinds. */
  grants: TokenGrants,
  /** An automation or program token's actions; empty for other kinds. */
  actions: z.array(z.string()),
  lastUsedAt: Timestamp.nullable(),
  expiresAt: Timestamp.nullable(),
  createdAt: Timestamp
})
export type ApiToken = z.infer<typeof ApiToken>

export const CreateApiTokenInput = z.object({
  name: z.string().trim().min(1).max(80),
  /** Never `program`: a program's token is made when an admin approves the program (decision 0006 point 2). */
  kind: ApiTokenKind.exclude(['program']),
  /**
   * Team member the token acts as. Defaults to the caller. `mcp` tokens must belong to an ai-role team member; an `automation` token
   * always belongs to the caller.
   */
  teamMemberId: Id.optional(),
  /** `null` = never expires. Required for `automation` tokens. */
  expiresAt: Timestamp.nullable().default(null),
  /** Required for `data` tokens, not allowed for the others. */
  grants: TokenGrants.default({}),
  /** Required for `automation` tokens: what it may do, of the caller's own actions. Not allowed for the others. */
  actions: z.array(z.string().max(200)).max(1000).default([])
})
export type CreateApiTokenInput = z.infer<typeof CreateApiTokenInput>

/** Returned once by `createApiToken`. The raw token is never retrievable again. */
export interface CreatedApiToken {
  token: ApiToken
  raw: string
}

/** The status classes a token's recent calls are filtered by (the API tokens screen's Recent calls). */
export const TokenRequestStatusClass = z.enum(['2xx', '4xx', '5xx'])
export type TokenRequestStatusClass = z.infer<typeof TokenRequestStatusClass>

/** A page of a token's recent calls, newest first, optionally of one status class. */
export const TokenRequestsQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(50),
  status: TokenRequestStatusClass.optional()
})
export type TokenRequestsQuery = z.infer<typeof TokenRequestsQuery>

/**
 * One call a token made (decision 0010 point 14): the route's pattern, never the path with its ids or its query
 * string. The client is kept only as a keyed hash, never the IP, and is not shown.
 */
export interface TokenRequest {
  id: string
  at: string
  method: string
  route: string
  status: number
  durationMs: number
}

/**
 * Answer of `POST /api/auth/login`: the signed-in team member, or — for editors with two-factor — a request for the code
 * (`POST /api/auth/two-factor`), with a short-lived cookie that remembers the password step.
 */
export const LoginResponse = z.union([
  z.object({ twoFactorRequired: z.literal(false), teamMember: TeamMember }),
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
export const PasswordConfirmInput = z.object({ password: z.string().refine(value => value.length >= 1, { message: 'Required', params: { key: 'common.errors.required' } }).max(256) })
export type PasswordConfirmInput = z.infer<typeof PasswordConfirmInput>

/** First step of setting up two-factor: the `otpauth://` link for the app (shown as a QR code) and backup codes. */
export const TwoFactorSetup = z.object({ totpURI: z.string(), backupCodes: z.array(z.string()) })
export type TwoFactorSetup = z.infer<typeof TwoFactorSetup>
