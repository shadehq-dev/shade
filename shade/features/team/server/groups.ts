import { and, asc, eq, inArray } from 'drizzle-orm'
import { recordAudit } from '../../../kernel/events/index.ts'
import type * as z from 'zod'
import { stepCache, type ServiceContext, inTransaction } from '../../../kernel/context.ts'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import { assertUnchangedSince, conflict, INVALID_INPUT, notFound, parseInput, validation } from '../../../kernel/errors.ts'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { normalizeUuid } from '../../../kernel/service-helpers.ts'
import { CreateTeamGroupInput, UpdateTeamGroupInput, type TeamGroup } from '../shared/groups.ts'
import { teamGroupMembers, teamGroups } from './groups.sql.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../kernel/data/module-data.ts'

/*
 * Team groups (decision 0010 point 19): named sets of team members, made by admins (`team.manage`) on the Team screen. A
 * member may be in several. An entry belongs to its creator's groups when it is made (the entries part keeps them), and
 * a custom role may limit what its members change to their groups' entries. Deleting a group takes it off every member
 * and every entry (the foreign keys cascade).
 */

type GroupRow = typeof teamGroups.$inferSelect

const groupNotFound = () => notFound({ key: 'team.errors.groupNotFound' }, 'Group not found')
const nameTaken = (name: string) => conflict({ key: 'team.errors.groupTaken', params: { name } }, `A group "${name}" already exists`)

/** The ids of the groups a team member is in, A–Z by id. No permission check: for the entries' limits and new entries. */
export async function groupIdsOf(ctx: DataContext, memberId: string): Promise<string[]> {
  const rows = await db(ctx).select({ id: teamGroupMembers.groupId }).from(teamGroupMembers).where(eq(teamGroupMembers.memberId, memberId))
  return rows.map(row => row.id).sort()
}

const memberGroups = stepCache<string[]>()

/**
 * `groupIdsOf` for `ctx`'s request or job step (decision 0019 point 8.3): read once there, and again after a group
 * changes in it; another request's change counts from the next request on.
 */
export function memberGroupsOf(ctx: { db: DbOrTx }, memberId: string): Promise<string[]> {
  return memberGroups.read(ctx, memberId, () => groupIdsOf(ctx, memberId))
}

/** Every group with its members, A–Z by name. Permission: `team.manage`. */
export async function listTeamGroups(ctx: ServiceContext): Promise<TeamGroup[]> {
  assertCan(ctx.actor, 'team.manage')
  const rows = await db(ctx).select().from(teamGroups).orderBy(asc(teamGroups.name))
  const members = rows.length ? await db(ctx).select().from(teamGroupMembers).where(inArray(teamGroupMembers.groupId, rows.map(row => row.id))) : []
  return rows.map(row => toGroup(row, members.filter(member => member.groupId === row.id).map(member => member.memberId)))
}

const toGroup = (row: GroupRow, members: string[]): TeamGroup => ({ id: row.id, name: row.name, members: [...members].sort(), updatedAt: row.updatedAt.toISOString() })

/** VALIDATION when one of `ids` is no team member. */
async function assertMembers(db: DbOrTx, ids: readonly string[]): Promise<string[]> {
  const unique = [...new Set(ids.map(id => id.toLowerCase()))]
  if (!unique.length) return []
  const found = await db.select({ id: teamMembers.id }).from(teamMembers).where(inArray(teamMembers.id, unique))
  const missing = unique.filter(id => !found.some(row => row.id === id))
  if (missing.length) throw validation(INVALID_INPUT, 'Invalid input', [{ path: 'members', message: `Not a team member: ${missing.join(', ')}` }])
  return unique.sort()
}

/** Makes a group with these members. Permission: `team.manage`. CONFLICT for a name that is taken. Audit `groups.create`. */
export async function createTeamGroup(ctx: ServiceContext, input: z.input<typeof CreateTeamGroupInput>): Promise<TeamGroup> {
  assertCan(ctx.actor, 'team.manage')
  const { name, members: chosen } = parseInput(CreateTeamGroupInput, input)
  return inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const members = await assertMembers(tx, chosen)
    // The name's index decides: a create of the same name at the same moment waits for this one, then finds it taken.
    const [row] = await tx.insert(teamGroups).values({ name }).onConflictDoNothing({ target: teamGroups.name }).returning()
    if (!row) throw nameTaken(name)
    if (members.length) await tx.insert(teamGroupMembers).values(members.map(memberId => ({ groupId: row.id, memberId })))
    await recordAudit(inTx, ctx, { action: 'groups.create', targetType: 'group', targetId: row.id, summary: `Created the group ${name}`, meta: { members } })
    return toGroup(row, members)
  }).finally(() => memberGroups.forget(ctx))
}

/**
 * Renames a group and sets its members (each left out stays). Permission: `team.manage`. NOT_FOUND; CONFLICT for a name
 * that is taken, and with `baseUpdatedAt` when someone else saved it since. Audit `groups.update` with the members added
 * and removed.
 */
export async function updateTeamGroup(ctx: ServiceContext, id: string, input: z.input<typeof UpdateTeamGroupInput>): Promise<TeamGroup> {
  assertCan(ctx.actor, 'team.manage')
  const { name, members: chosen, baseUpdatedAt } = parseInput(UpdateTeamGroupInput, input)
  const key = normalizeUuid(id)
  if (!key) throw groupNotFound()
  return inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [before] = await tx.select().from(teamGroups).where(eq(teamGroups.id, key)).for('update')
    if (!before) throw groupNotFound()
    assertUnchangedSince(baseUpdatedAt, before.updatedAt)
    const had = (await tx.select({ id: teamGroupMembers.memberId }).from(teamGroupMembers).where(eq(teamGroupMembers.groupId, key))).map(row => row.id)
    const members = chosen === undefined ? had : await assertMembers(tx, chosen)
    const added = members.filter(member => !had.includes(member))
    const removed = had.filter(member => !members.includes(member))
    const renamed = name !== undefined && name !== before.name
    if (renamed) {
      const [taken] = await tx.select({ id: teamGroups.id }).from(teamGroups).where(eq(teamGroups.name, name))
      if (taken) throw nameTaken(name)
    }
    // Always later than the version read, even within its millisecond: a form read before this save must not match it.
    const updatedAt = new Date(Math.max(Date.now(), before.updatedAt.getTime() + 1))
    const [row] = await tx.update(teamGroups).set({ name: name ?? before.name, updatedAt }).where(eq(teamGroups.id, key)).returning()
    if (removed.length) await tx.delete(teamGroupMembers).where(and(eq(teamGroupMembers.groupId, key), inArray(teamGroupMembers.memberId, removed)))
    if (added.length) await tx.insert(teamGroupMembers).values(added.map(memberId => ({ groupId: key, memberId })))
    await recordAudit(inTx, ctx, {
      action: 'groups.update',
      targetType: 'group',
      targetId: key,
      summary: renamed ? `Renamed the group ${before.name} to ${name}` : `Changed the group ${before.name}`,
      meta: { added, removed, ...(renamed ? { name: { from: before.name, to: name } } : {}) }
    })
    return toGroup(row!, members)
  }).finally(() => memberGroups.forget(ctx))
}

/**
 * Deletes a group: it leaves its members and every entry it was on (the foreign keys cascade). Permission: `team.manage`.
 * NOT_FOUND. Audit `groups.delete`.
 */
export async function deleteTeamGroup(ctx: ServiceContext, id: string): Promise<void> {
  assertCan(ctx.actor, 'team.manage')
  const key = normalizeUuid(id)
  if (!key) throw groupNotFound()
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [row] = await tx.delete(teamGroups).where(eq(teamGroups.id, key)).returning()
    if (!row) throw groupNotFound()
    await recordAudit(inTx, ctx, { action: 'groups.delete', targetType: 'group', targetId: key, summary: `Deleted the group ${row.name}` })
  }).finally(() => memberGroups.forget(ctx))
}

/** The groups among `ids` that exist, for an entry's groups. No permission check: the caller has made it. */
export async function existingGroupIds(ctx: DataContext, ids: readonly string[]): Promise<string[]> {
  if (!ids.length) return []
  const rows = await db(ctx).select({ id: teamGroups.id }).from(teamGroups).where(inArray(teamGroups.id, [...ids]))
  return rows.map(row => row.id).sort()
}
