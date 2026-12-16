import { eq } from 'drizzle-orm'
import { recordAudit } from '../../../kernel/events/index.ts'
import { Theme } from '../shared/appearance.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import { notFound } from '../../../kernel/errors.ts'
import { teamMembers } from '../../../kernel/identity/identity.sql.ts'
import { normalizeUuid } from '../../../kernel/service-helpers.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../kernel/data/module-data.ts'
import { inTransaction } from '../../../kernel/context.ts'

/**
 * A team member's own admin theme, or null when they have none (or the stored one no longer fits: the contrast
 * rules changed). Without a permission check, for `getAppearance`, which answers it to them only.
 */
export async function readOwnTheme(ctx: DataContext, memberId: string): Promise<Theme | null> {
  const id = normalizeUuid(memberId)
  const [row] = id ? await db(ctx).select({ appearance: teamMembers.appearance }).from(teamMembers).where(eq(teamMembers.id, id)) : []
  const parsed = Theme.nullable().safeParse(row?.appearance ?? null)
  return parsed.success ? parsed.data : null
}

/**
 * Stores the signed-in team member's own theme (already validated by `setOwnAppearance`), or null to reset it.
 * Audited as `team.update` on themselves when it changed.
 */
export async function storeOwnTheme(ctx: ServiceContext, memberId: string, theme: Theme | null): Promise<void> {
  const id = normalizeUuid(memberId)
  if (!id) throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const [row] = await tx.select({ appearance: teamMembers.appearance }).from(teamMembers).where(eq(teamMembers.id, id)).for('update')
    if (!row) throw notFound({ key: 'team.errors.memberNotFound' }, 'Team member not found')
    if (JSON.stringify(row.appearance ?? null) === JSON.stringify(theme)) return
    await tx.update(teamMembers).set({ appearance: theme }).where(eq(teamMembers.id, id))
    await recordAudit(inTx, ctx, { action: 'team.update', targetType: 'team-member', targetId: id, summary: theme ? 'Changed their admin theme' : 'Reset their admin theme' })
  })
}
