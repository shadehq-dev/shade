import * as z from 'zod'
import { Id } from './common.ts'

/*
 * Who performs a call (decision 0003: the kernel's own types). Accounts (editors, tokens) and the API build actors;
 * permissions check them. Browser-safe: the admin uses these too.
 */

/** The roles a team member has (the `team_members` table, the Team screen): admins, editors and AI team members. */
export const TeamRole = z.enum(['admin', 'editor', 'ai'])
export type TeamRole = z.infer<typeof TeamRole>

/**
 * Who an actor is: a team member's role; `plugin` for a module doing its own work, which no editor started (decision
 * 0011): its schedules and its public and user routes, holding exactly what its manifest's `uses` lists; or `system` for
 * core's own work that no person started (decision 0010 point 16): its schedules, the queue's deliveries, reading the site's
 * addresses, holding exactly the modules' `system` grants; or `program` for one of the client's programs calling the API
 * with its own token (decision 0006 point 2), holding exactly the actions its approved declaration `uses`. No team member ever has the
 * `plugin`, `system` or `program` role, and none of them gets a custom role.
 */
export const Role = z.enum([...TeamRole.options, 'package', 'system', 'program'])
export type Role = z.infer<typeof Role>

/** The roles whose defaults a collection or a module may extend: neither admins (who have everything) nor modules. */
export type GrantableRole = Exclude<TeamRole, 'admin'>

/**
 * Id of the synthetic actors for work no team member did: CLI scripts before any team member exists, core's own work
 * (`systemActor`), modules acting as themselves. Not a real row, so the audit log stores it as a null actorId with the
 * actor's name.
 */
export const SYSTEM_ACTOR_ID = '00000000-0000-0000-0000-000000000000'

/**
 * The team member behind a change, for the `createdBy` and `updatedBy` columns: the actor's id, or null for the
 * system and for a module acting as itself (both `SYSTEM_ACTOR_ID`, never a row).
 */
export function teamMemberIdOf(ctx: { actor?: { id: string } | null }): string | null {
  return ctx.actor && ctx.actor.id !== SYSTEM_ACTOR_ID ? ctx.actor.id : null
}

/** Which surface a call came through. Stored on audit entries. */
export const Via = z.enum(['admin', 'api', 'mcp', 'cli'])
export type Via = z.infer<typeof Via>

/** A custom role's key (decision 0010): `blog-editor`. */
export const RoleKey = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, 'Use lowercase letters, digits and dashes').min(2).max(40)

/**
 * The key a team member's custom role is given under: an admin's role (`RoleKey`), or a module's role as
 * `<module>.<role>` (`commerce.shop-manager`), which only the module declares.
 */
export const CustomRoleKey = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?:\.[a-z][a-z0-9]*(?:-[a-z0-9]+)*)?$/, 'Use lowercase letters, digits and dashes').min(2).max(81)

/**
 * What a data token may do per collection (decision 0010): `read`, or `write` (also create, update, delete and
 * publish). Keys are collection slugs.
 */
export const TokenGrants = z.record(z.string().regex(/^[a-z][a-z0-9-]*$/).max(100), z.enum(['read', 'write']))
export type TokenGrants = z.infer<typeof TokenGrants>

/**
 * An API token's kind (`api_tokens.kind`): `read` (published content), `build` (a read token that also reports builds),
 * `data` (chosen collections, decision 0010), `automation` (chosen actions on the admin API, decision 0010 point 14),
 * `mcp` (an AI team member's) and `program` (a client program's, decision 0006 point 2). Each is a preset of a
 * surface and the token's own set (decision 0010 point 5, `TOKEN_PRESETS`).
 */
export const ApiTokenKind = z.enum(['read', 'mcp', 'data', 'build', 'program', 'automation'])
export type ApiTokenKind = z.infer<typeof ApiTokenKind>

/** A user as other parts show them (the audit screen's people): who, not what they may do. */
export interface TeamMemberSummary {
  id: string
  name: string
  email: string
}

/** The authenticated principal performing a call. Carried in `ServiceContext.actor`. */
export const Actor = z.object({
  id: Id,
  role: Role,
  name: z.string(),
  /** An editor's custom role key (decision 0010): `can` then checks that role's actions instead of the editor's. */
  customRole: CustomRoleKey.nullish(),
  /**
   * Set when a team member acts through an API token (decision 0010 point 5): its kind, a preset of what it holds of
   * its own (`TOKEN_PRESETS`), and the actions chosen for it (a data token's collections, an automation token's
   * actions; empty for the other kinds). It holds what both its member's role and its own set allow, now, so a
   * member's lost right is the token's at once (`decide`).
   */
  token: z.object({ kind: ApiTokenKind, actions: z.array(z.string()) }).optional(),
  /** Set for a module's read models (`moduleReader`, decision 0012): the module's own actor, reading only. */
  readOnly: z.literal(true).optional(),
  /** Set for a module actor (`role: 'package'`, decision 0011): the module whose declared `uses` it holds. */
  plugin: z.string().optional(),
  /** Set for a program's actor (`role: 'program'`, decision 0006 point 2): the program whose token it is. */
  program: z.string().optional(),
  /** Set for a program's actor: the actions its approved declaration `uses`, and nothing else (`can`). */
  uses: z.array(z.string()).optional()
})
export type Actor = z.infer<typeof Actor>

/**
 * The actor a module acts as when no editor started its work (decision 0011): its schedules, its public and user routes.
 * It holds exactly the actions the module's manifest lists in `uses`, nothing by default. Its name, `package:<name>`,
 * is what the audit log records.
 */
export function moduleActor(plugin: string): Actor {
  return { id: SYSTEM_ACTOR_ID, role: 'package', name: `package:${plugin}`, plugin }
}

/**
 * The actor a module's read models act as (decision 0012): the module's own actor, reading only. Behind a read or
 * build token, a read model may read what the module's `uses` lists and nothing more: never another module's
 * collections (unless shared), and never a write.
 */
export function moduleReader(plugin: string): Actor {
  return { ...moduleActor(plugin), readOnly: true }
}

/**
 * The actor of core's own work that no person started (decision 0010 point 16): `system: <name>` in the audit log
 * (`system: content-delivery.build-hooks.sweep`, `system: retention`). It holds exactly the modules' `system` grants
 * (`systemActions`, `permissions.ts`): a background job that tries anything else is refused like any actor. Made through `systemContext` (`context.ts`).
 */
export function systemActor(name: string): Actor {
  return { id: SYSTEM_ACTOR_ID, role: 'system', name: `system: ${name}` }
}

/**
 * The actor of one of the client's programs, calling the API with its own token (decision 0006 point 2): `program:<name>` in
 * the audit log. It holds exactly the actions its approved declaration lists in `uses`, never one that stays with
 * admins (`can`). No team member stands behind it, so it is `SYSTEM_ACTOR_ID`, never a row.
 */
export function programActor(program: string, uses: readonly string[]): Actor {
  return { id: SYSTEM_ACTOR_ID, role: 'program', name: `program:${program}`, program, uses: [...uses] }
}
