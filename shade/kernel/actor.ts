import * as z from 'zod'
import { Id } from './common.ts'

/*
 * Who performs a call (decision 0004: the kernel's own types). Users (editors, tokens) and the API build actors;
 * permissions check them. Browser-safe: the admin uses these too.
 */

/** The roles a team member has (the `team_members` table, the Team screen): admins, editors and AI team members. */
export const TeamRole = z.enum(['admin', 'editor', 'ai'])
export type TeamRole = z.infer<typeof TeamRole>

/**
 * Who an actor is: a team member's role; `plugin` for a plugin doing its own work, which no editor started (decision
 * 0008): its schedules and its public and user routes, holding exactly what its manifest's `uses` lists; or `system` for
 * core's own work that no person started (decision 0006 point 14): its schedules, the queue's deliveries, reading the site's
 * addresses, holding exactly `SYSTEM_ACTIONS`; or `service` for one of the client's services calling the API with its own
 * token (decision 0002 point 14), holding exactly the actions its approved declaration `uses`. No team member ever has the
 * `plugin`, `system` or `service` role, and none of them gets a custom role.
 */
export const Role = z.enum([...TeamRole.options, 'plugin', 'system', 'service'])
export type Role = z.infer<typeof Role>

/** The roles whose defaults a collection or a plugin may extend: neither admins (who have everything) nor plugins. */
export type GrantableRole = Exclude<TeamRole, 'admin'>

/**
 * Id of the synthetic actors for work no team member did: CLI scripts before any team member exists, core's own work
 * (`systemActor`), plugins acting as themselves. Not a real row, so the audit log stores it as a null actorId with the
 * actor's name.
 */
export const SYSTEM_ACTOR_ID = '00000000-0000-0000-0000-000000000000'

/**
 * The team member behind a change, for the `createdBy` and `updatedBy` columns: the actor's id, or null for the
 * system and for a plugin acting as itself (both `SYSTEM_ACTOR_ID`, never a row).
 */
export function teamMemberIdOf(ctx: { actor?: { id: string } | null }): string | null {
  return ctx.actor && ctx.actor.id !== SYSTEM_ACTOR_ID ? ctx.actor.id : null
}

/** Which surface a call came through. Stored on audit entries. */
export const Via = z.enum(['admin', 'api', 'mcp', 'cli'])
export type Via = z.infer<typeof Via>

/** A custom role's key (decision 0006): `blog-editor`. */
export const RoleKey = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, 'Use lowercase letters, digits and dashes').min(2).max(40)

/**
 * The key a team member's custom role is given under: an admin's role (`RoleKey`), or a plugin's role as
 * `<plugin>.<role>` (`commerce.shop-manager`), which only the plugin declares.
 */
export const CustomRoleKey = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?:\.[a-z][a-z0-9]*(?:-[a-z0-9]+)*)?$/, 'Use lowercase letters, digits and dashes').min(2).max(81)

/**
 * What a data token may do per collection (decision 0006): `read`, or `write` (also create, update, delete and
 * publish). Keys are collection slugs.
 */
export const TokenGrants = z.record(z.string().regex(/^[a-z][a-z0-9-]*$/).max(100), z.enum(['read', 'write']))
export type TokenGrants = z.infer<typeof TokenGrants>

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
  /** An editor's custom role key (decision 0006): `can` then checks that role's actions instead of the editor's. */
  customRole: CustomRoleKey.nullish(),
  /** Set for a read API token: only `….read` actions are allowed, whatever the owner's role (`can`). */
  readOnly: z.literal(true).optional(),
  /** Set for a build API token (with `readOnly`): it may also report builds (`build.report`), nothing else. */
  build: z.literal(true).optional(),
  /** Set for a data token (decision 0006): only these collections, with this access, within the owner's role. */
  grants: TokenGrants.optional(),
  /** Set for a plugin actor (`role: 'plugin'`, decision 0008): the plugin whose declared `uses` it holds. */
  plugin: z.string().optional(),
  /** Set for a service's actor (`role: 'service'`, decision 0002 point 14): the service whose token it is. */
  service: z.string().optional(),
  /** Set for a service's actor: the actions its approved declaration `uses`, and nothing else (`can`). */
  uses: z.array(z.string()).optional(),
  /**
   * Set for an automation token (decision 0006 point 12): the actions chosen for it. It acts as its owner, with what
   * the owner's role allows now **and** only these, never one that stays with people (`isForbiddenToAutomation`).
   */
  automation: z.array(z.string()).optional()
})
export type Actor = z.infer<typeof Actor>

/**
 * The actor a plugin acts as when no editor started its work (decision 0008): its schedules, its public and user routes.
 * It holds exactly the actions the plugin's manifest lists in `uses`, nothing by default. Its name, `plugin:<name>`,
 * is what the audit log records.
 */
export function pluginActor(plugin: string): Actor {
  return { id: SYSTEM_ACTOR_ID, role: 'plugin', name: `plugin:${plugin}`, plugin }
}

/**
 * The actor a plugin's read models act as (decision 0013): the plugin's own actor, reading only. Behind a read or
 * build token, a read model may read what the plugin's `uses` lists and nothing more: never another plugin's
 * collections (unless shared), and never a write.
 */
export function pluginReader(plugin: string): Actor {
  return { ...pluginActor(plugin), readOnly: true }
}

/**
 * The actor of core's own work that no person started (decision 0006 point 14): `system: <name>` in the audit log
 * (`system: publishing.schedules`, `system: retention`). It holds exactly `SYSTEM_ACTIONS` (`permissions.ts`): a
 * background job that tries anything else is refused like any actor. Made through `systemContext` (`context.ts`).
 */
export function systemActor(name: string): Actor {
  return { id: SYSTEM_ACTOR_ID, role: 'system', name: `system: ${name}` }
}

/**
 * The actor of one of the client's services, calling the API with its own token (decision 0002 point 14): `service:<name>` in
 * the audit log. It holds exactly the actions its approved declaration lists in `uses`, never one that stays with
 * admins (`can`). No team member stands behind it, so it is `SYSTEM_ACTOR_ID`, never a row.
 */
export function serviceActor(service: string, uses: readonly string[]): Actor {
  return { id: SYSTEM_ACTOR_ID, role: 'service', name: `service:${service}`, service, uses: [...uses] }
}
