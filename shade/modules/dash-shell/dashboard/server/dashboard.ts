import { eq, isNull } from 'drizzle-orm'
import { recordAudit } from '../../../../kernel/events/index.ts'
import { inTransaction, type ServiceContext } from '../../../../kernel/context.ts'
import type { Database } from '../../../../kernel/db/index.ts'
import { advisoryLock } from '../../../../kernel/db/locks.ts'
import type { ValidationIssue } from '../../../../kernel/common.ts'
import { fromZodError, INVALID_INPUT, parseInput, validation } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { installedModules } from '../../../../kernel/modules/loader.ts'
import { settingsSchema } from '../../../../modules/packages/packages/server/index.ts'
import { DashboardScope, SaveDashboardLayoutInput, type DashboardLayoutView, type DashboardCard } from '../shared/dashboard.ts'
import { dashboardLayouts } from './dashboard.sql.ts'
import { db } from './data.ts'
import { memberOf } from './member.ts'

/*
 * Dashboard layouts (decision 0012 point 22). Every team member has a layout of their own on top of the instance default that
 * admins set; without either, the admin builds the built-in default from the cards it knows. Cards are named by
 * id only: one whose module is off, removed, or that the viewer may not see is left out when it renders, and kept.
 */

const ownedBy = (ownerId: string | null) => ownerId === null ? isNull(dashboardLayouts.ownerId) : eq(dashboardLayouts.ownerId, ownerId)

/** The cards stored for an owner (none: the default), or null when nothing is stored. */
async function stored(db: Database, ownerId: string | null): Promise<DashboardCard[] | null> {
  const [row] = await db.select({ cards: dashboardLayouts.cards }).from(dashboardLayouts).where(ownedBy(ownerId))
  return row?.cards ?? null
}

/**
 * The layout the signed-in team member sees: their own, else the instance default, else the built-in (no cards;
 * the admin builds it). `hasDefault` says whether an instance default is stored. FORBIDDEN for anyone but a team
 * member in person (tokens, modules, services, the system).
 */
export async function getDashboardLayout(ctx: ServiceContext): Promise<DashboardLayoutView> {
  const memberId = memberOf(ctx)
  const own = await stored(db(ctx), memberId)
  const fallback = await stored(db(ctx), null)
  if (own) return { cards: own, source: 'own', hasDefault: fallback !== null }
  if (fallback) return { cards: fallback, source: 'default', hasDefault: true }
  return { cards: [], source: 'built-in', hasDefault: false }
}

const noSettings = (index: number): ValidationIssue => ({ path: `cards.${index}.settings`, message: 'This card has no settings', key: 'dashboard.errors.noSettings' })

/**
 * Checks each card's settings: none on a core card; those of an installed module's widget against the widget's
 * fields (the values come back as checked). A card of a module that is not installed, or of a widget it no longer
 * has, is kept as it is, so it works again when the module does (decision 0012 point 22.4).
 */
function checkSettings(cards: DashboardCard[]): { cards: DashboardCard[], issues: ValidationIssue[] } {
  const issues: ValidationIssue[] = []
  const installed = installedModules()
  const checked = cards.map((entry, index): DashboardCard => {
    const [owner = '', id = ''] = entry.card.split(':')
    if (owner === 'core') {
      if (entry.settings !== undefined) issues.push(noSettings(index))
      return entry
    }
    const widget = installed.find(plugin => plugin.name === owner)?.admin?.widgets?.find(candidate => candidate.id === id)
    if (!widget) return entry
    const fields = widget.settings ?? []
    if (!fields.length) {
      if (entry.settings !== undefined && Object.keys(entry.settings).length) issues.push(noSettings(index))
      return { card: entry.card, size: entry.size }
    }
    const parsed = settingsSchema(fields, 'draft').safeParse(entry.settings ?? {})
    if (!parsed.success) {
      for (const issue of fromZodError(parsed.error).issues ?? []) {
        issues.push({ ...issue, path: `cards.${index}.settings${issue.path ? `.${issue.path}` : ''}` })
      }
      return entry
    }
    return { ...entry, settings: parsed.data as Record<string, unknown> }
  })
  return { cards: checked, issues }
}

/**
 * Saves the member's own layout, or (`scope: 'default'`, permission `settings.update`) the instance default. VALIDATION
 * for more than 24 cards, an id that is not `<module>:<card>`, settings on a core card, and settings an installed
 * module's widget does not accept. Audited as `dashboard.update` on the `dashboard` target.
 */
export async function saveDashboardLayout(ctx: ServiceContext, input: SaveDashboardLayoutInput): Promise<DashboardLayoutView> {
  const memberId = memberOf(ctx)
  const parsed = parseInput(SaveDashboardLayoutInput, input)
  if (parsed.scope === 'default') assertCan(ctx.actor, 'settings.update')
  const { cards, issues } = checkSettings(parsed.cards)
  if (issues.length) throw validation(INVALID_INPUT, 'Invalid input', issues)

  const ownerId = parsed.scope === 'own' ? memberId : null
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    // A first save has no row to lock: two at once (two tabs, two admins) take turns here, and the second replaces it.
    await advisoryLock(tx, `dashboard:${ownerId ?? 'default'}`)
    const [existing] = await tx.select({ id: dashboardLayouts.id }).from(dashboardLayouts).where(ownedBy(ownerId)).for('update')
    if (existing) await tx.update(dashboardLayouts).set({ cards }).where(eq(dashboardLayouts.id, existing.id))
    else await tx.insert(dashboardLayouts).values({ ownerId, cards })
    await recordAudit(inTx, ctx, {
      action: 'dashboard.update',
      targetType: 'dashboard',
      targetId: parsed.scope === 'own' ? memberId : 'default',
      summary: parsed.scope === 'own' ? 'Changed their dashboard' : 'Changed the default dashboard',
      meta: { scope: parsed.scope, cards: cards.map(entry => entry.card) }
    })
  })
  return getDashboardLayout(ctx)
}

/**
 * Deletes the member's own layout (`own`: they see the default again), or the instance default (`default`, permission
 * `settings.update`: whoever has no layout of their own sees the built-in one). Audited as `dashboard.reset` when a
 * layout was there.
 */
export async function resetDashboardLayout(ctx: ServiceContext, scope: DashboardScope): Promise<DashboardLayoutView> {
  const memberId = memberOf(ctx)
  const chosen = parseInput(DashboardScope, scope)
  if (chosen === 'default') assertCan(ctx.actor, 'settings.update')
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    const removed = await tx.delete(dashboardLayouts)
      .where(ownedBy(chosen === 'own' ? memberId : null))
      .returning({ id: dashboardLayouts.id })
    if (!removed.length) return
    await recordAudit(inTx, ctx, {
      action: 'dashboard.reset',
      targetType: 'dashboard',
      targetId: chosen === 'own' ? memberId : 'default',
      summary: chosen === 'own' ? 'Reset their dashboard to the default' : 'Removed the default dashboard',
      meta: { scope: chosen }
    })
  })
  return getDashboardLayout(ctx)
}
