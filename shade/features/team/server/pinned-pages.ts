import { eq } from 'drizzle-orm'
import type { DbOrTx } from '../../../kernel/db/index.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import { notFound, parseInput } from '../../../kernel/errors.ts'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'
import { assertInPerson, assertSignedIn } from '../../../kernel/permissions.ts'
import { normalizeUuid } from '../../../kernel/service-helpers.ts'
import { MAX_PINNED_PAGES, PinnedPagePath, SetPinnedPagesInput, type PinnedPages } from '../shared/pinned-pages.ts'

/** The pages a member pinned, in order; anything stored that no longer fits (a path rule changed) is left out. */
async function readPins(db: DbOrTx, memberId: string): Promise<string[]> {
  const id = normalizeUuid(memberId)
  const [row] = id ? await db.select({ pins: teamMembers.pinnedPages }).from(teamMembers).where(eq(teamMembers.id, id)) : []
  const paths = (row?.pins ?? []).filter(path => PinnedPagePath.safeParse(path).success)
  return [...new Set(paths)].slice(0, MAX_PINNED_PAGES)
}

/**
 * The admin pages the signed-in team member pinned under the Inbox, in the order they pinned them. Any signed-in team
 * member: it is their own list.
 */
export async function getPinnedPages(ctx: ServiceContext): Promise<PinnedPages> {
  assertSignedIn(ctx.actor)
  return { paths: await readPins(ctx.db, ctx.actor.id) }
}

/**
 * Saves the signed-in team member's pinned pages (any role; it is their own preference, as their theme is): well-formed
 * admin paths, none twice, at most `MAX_PINNED_PAGES`. A page that no longer opens for them (a role change, a plugin
 * switched off) stays stored and is left out of the sidebar when it is built. Answers the list now stored.
 */
export async function setPinnedPages(ctx: ServiceContext, input: SetPinnedPagesInput): Promise<PinnedPages> {
  assertInPerson(ctx.actor)
  const { paths } = parseInput(SetPinnedPagesInput, input)
  const id = normalizeUuid(ctx.actor.id)
  if (!id) throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
  const [row] = await ctx.db.update(teamMembers).set({ pinnedPages: paths }).where(eq(teamMembers.id, id)).returning({ id: teamMembers.id })
  if (!row) throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
  return { paths }
}
