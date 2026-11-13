import { and, eq, inArray } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'
import type { TeamRole } from '../../../kernel/actor.ts'
import { apiTokens } from './team.sql.ts'

/*
 * What other parts ask the team about its members (decision 0004, point 20.2): the team owns `team_members`, so a name for
 * an id, the active admins and the like are answered here, batched (one query for any number of ids), never by a join
 * in the asking part. They take a database or transaction and no actor: every caller checked its own permission first,
 * and shows only the fields it needs.
 */

/** The fields of a team member other parts show or decide on. */
export interface TeamMemberBrief {
  id: string
  name: string
  role: TeamRole
  /** An editor's custom role (decision 0006). */
  customRole: string | null
  active: boolean
}

const unique = (ids: readonly (string | null | undefined)[]) => [...new Set(ids.filter((id): id is string => !!id))]

/** The team members among `ids`, by id; an id that is no team member (deleted, or never one) is not in the map. One query. */
export async function teamMembersOf(db: DbOrTx, ids: readonly (string | null | undefined)[]): Promise<Map<string, TeamMemberBrief>> {
  const wanted = unique(ids)
  if (!wanted.length) return new Map()
  const rows = await db.select({ id: teamMembers.id, name: teamMembers.name, role: teamMembers.role, customRole: teamMembers.customRole, active: teamMembers.active })
    .from(teamMembers).where(inArray(teamMembers.id, wanted))
  return new Map(rows.map(row => [row.id, row]))
}

/** The name of each team member among `ids`, by id (a missing id has no name). One query. */
export async function teamMemberNames(db: DbOrTx, ids: readonly (string | null | undefined)[]): Promise<Map<string, string>> {
  return new Map([...await teamMembersOf(db, ids)].map(([id, member]) => [id, member.name]))
}

/** The active admins (their ids and addresses), the ones alerts and notices go to; at most `limit` when given. */
export async function activeAdmins(db: DbOrTx, limit?: number): Promise<{ id: string, email: string }[]> {
  const query = db.select({ id: teamMembers.id, email: teamMembers.email }).from(teamMembers).where(and(eq(teamMembers.role, 'admin'), eq(teamMembers.active, true)))
  return limit === undefined ? query : query.limit(limit)
}

/** The ids of the team members that are AI accounts (role `ai`). */
export async function aiTeamMemberIds(db: DbOrTx): Promise<string[]> {
  return (await db.select({ id: teamMembers.id }).from(teamMembers).where(eq(teamMembers.role, 'ai'))).map(row => row.id)
}

/** The first characters of each API token among `ids`, by token id, for display. One query. */
export async function apiTokenPrefixes(db: DbOrTx, ids: readonly (string | null | undefined)[]): Promise<Map<string, string>> {
  const wanted = unique(ids)
  if (!wanted.length) return new Map()
  const rows = await db.select({ id: apiTokens.id, prefix: apiTokens.prefix }).from(apiTokens).where(inArray(apiTokens.id, wanted))
  return new Map(rows.map(row => [row.id, row.prefix]))
}
