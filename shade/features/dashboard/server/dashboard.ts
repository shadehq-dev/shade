import { eq, isNull } from 'drizzle-orm'
import { teamMemberIdOf } from '../../../kernel/actor.ts'
import type { ServiceContext } from '../../../kernel/context.ts'
import type { Database } from '../../../kernel/db/index.ts'
import { advisoryLock } from '../../../kernel/db/locks.ts'
import type { ValidationIssue } from '../../../kernel/common.ts'
import { forbidden, fromZodError, INVALID_INPUT, parseInput, validation } from '../../../kernel/errors.ts'
import { assertCan, assertInPerson } from '../../../kernel/permissions.ts'
import { installedPlugins } from '../../../kernel/plugins/loader.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { settingsSchema } from '../../plugin-manager/server/index.ts'
import { DashboardScope, SaveDashboardLayoutInput, type DashboardLayoutView, type DashboardModule } from '../shared/dashboard.ts'
import { dashboardLayouts } from './dashboard.sql.ts'

/*
 * Dashboard layouts (decision 0009 point 22). Every team member has a layout of their own on top of the instance default that
 * admins set; without either, the admin builds the built-in default from the modules it knows. Modules are named by
 * id only: one whose plugin is off, removed, or that the viewer may not see is left out when it renders, and kept.
 */

/** The team member behind the call. FORBIDDEN for tokens, plugins, services and the system: a layout is a person's. */
function memberOf(ctx: ServiceContext): string {
  assertInPerson(ctx.actor)
  const id = teamMemberIdOf(ctx)
  if (!id || ctx.actor.readOnly || ctx.actor.build || ctx.actor.grants) {
    throw forbidden({ key: 'dashboard.errors.membersOnly' }, 'Only a signed-in team member has a dashboard')
  }
  return id
}

const ownedBy = (ownerId: string | null) => ownerId === null ? isNull(dashboardLayouts.ownerId) : eq(dashboardLayouts.ownerId, ownerId)

/** The modules stored for an owner (none: the default), or null when nothing is stored. */
async function stored(db: Database, ownerId: string | null): Promise<DashboardModule[] | null> {
  const [row] = await db.select({ modules: dashboardLayouts.modules }).from(dashboardLayouts).where(ownedBy(ownerId))
  return row?.modules ?? null
}

/**
 * The layout the signed-in team member sees: their own, else the instance default, else the built-in (no modules;
 * the admin builds it). `hasDefault` says whether an instance default is stored. FORBIDDEN for anyone but a team
 * member in person (tokens, plugins, services, the system).
 */
export async function getDashboardLayout(ctx: ServiceContext): Promise<DashboardLayoutView> {
  const memberId = memberOf(ctx)
  const own = await stored(ctx.db, memberId)
  const fallback = await stored(ctx.db, null)
  if (own) return { modules: own, source: 'own', hasDefault: fallback !== null }
  if (fallback) return { modules: fallback, source: 'default', hasDefault: true }
  return { modules: [], source: 'built-in', hasDefault: false }
}

const noSettings = (index: number): ValidationIssue => ({ path: `modules.${index}.settings`, message: 'This module has no settings', key: 'dashboard.errors.noSettings' })

/**
 * Checks each module's settings: none on a core module; those of an installed plugin's widget against the widget's
 * fields (the values come back as checked). A module of a plugin that is not installed, or of a widget it no longer
 * has, is kept as it is, so it works again when the plugin does (decision 0009 point 22.4).
 */
function checkSettings(modules: DashboardModule[]): { modules: DashboardModule[], issues: ValidationIssue[] } {
  const issues: ValidationIssue[] = []
  const installed = installedPlugins()
  const checked = modules.map((entry, index): DashboardModule => {
    const [owner = '', id = ''] = entry.module.split(':')
    if (owner === 'core') {
      if (entry.settings !== undefined) issues.push(noSettings(index))
      return entry
    }
    const widget = installed.find(plugin => plugin.name === owner)?.admin?.widgets?.find(candidate => candidate.id === id)
    if (!widget) return entry
    const fields = widget.settings ?? []
    if (!fields.length) {
      if (entry.settings !== undefined && Object.keys(entry.settings).length) issues.push(noSettings(index))
      return { module: entry.module, size: entry.size }
    }
    const parsed = settingsSchema(fields, 'draft').safeParse(entry.settings ?? {})
    if (!parsed.success) {
      for (const issue of fromZodError(parsed.error).issues ?? []) {
        issues.push({ ...issue, path: `modules.${index}.settings${issue.path ? `.${issue.path}` : ''}` })
      }
      return entry
    }
    return { ...entry, settings: parsed.data as Record<string, unknown> }
  })
  return { modules: checked, issues }
}

/**
 * Saves the member's own layout, or (`scope: 'default'`, permission `settings.update`) the instance default. VALIDATION
 * for more than 24 modules, an id that is not `<plugin>:<module>`, settings on a core module, and settings an installed
 * plugin's widget does not accept. Audited as `dashboard.update` on the `dashboard` target.
 */
export async function saveDashboardLayout(ctx: ServiceContext, input: SaveDashboardLayoutInput): Promise<DashboardLayoutView> {
  const memberId = memberOf(ctx)
  const parsed = parseInput(SaveDashboardLayoutInput, input)
  if (parsed.scope === 'default') assertCan(ctx.actor, 'settings.update')
  const { modules, issues } = checkSettings(parsed.modules)
  if (issues.length) throw validation(INVALID_INPUT, 'Invalid input', issues)

  const ownerId = parsed.scope === 'own' ? memberId : null
  await ctx.db.transaction(async (tx) => {
    // A first save has no row to lock: two at once (two tabs, two admins) take turns here, and the second replaces it.
    await advisoryLock(tx, `dashboard:${ownerId ?? 'default'}`)
    const [existing] = await tx.select({ id: dashboardLayouts.id }).from(dashboardLayouts).where(ownedBy(ownerId)).for('update')
    if (existing) await tx.update(dashboardLayouts).set({ modules }).where(eq(dashboardLayouts.id, existing.id))
    else await tx.insert(dashboardLayouts).values({ ownerId, modules })
    await recordAudit(tx, ctx, {
      action: 'dashboard.update',
      targetType: 'dashboard',
      targetId: parsed.scope === 'own' ? memberId : 'default',
      summary: parsed.scope === 'own' ? 'Changed their dashboard' : 'Changed the default dashboard',
      meta: { scope: parsed.scope, modules: modules.map(entry => entry.module) }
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
  await ctx.db.transaction(async (tx) => {
    const removed = await tx.delete(dashboardLayouts)
      .where(ownedBy(chosen === 'own' ? memberId : null))
      .returning({ id: dashboardLayouts.id })
    if (!removed.length) return
    await recordAudit(tx, ctx, {
      action: 'dashboard.reset',
      targetType: 'dashboard',
      targetId: chosen === 'own' ? memberId : 'default',
      summary: chosen === 'own' ? 'Reset their dashboard to the default' : 'Removed the default dashboard',
      meta: { scope: chosen }
    })
  })
  return getDashboardLayout(ctx)
}
