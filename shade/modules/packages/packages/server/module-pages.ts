import { asc, eq } from 'drizzle-orm'
import { recordAudit } from '../../../../kernel/events/index.ts'
import type * as z from 'zod'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { fromZodError, notFound, parseInput } from '../../../../kernel/errors.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { isInstalledModuleOn } from '../../../../kernel/modules/switch.ts'
import { buildEntrySchema } from '../../../../modules/content/entries/shared/index.ts'
import { adminPageKey, SaveUntrustedModulePageInput, type SandboxAdminPage, type UntrustedModulePage, type UntrustedModulePageLink } from '../shared/untrusted.ts'
// The kv part registers its bridge with this module at load (RS9g), so it is not imported here.
import { kvBridge } from './capability-bridges.ts'
import { untrustedModules } from './untrusted.sql.ts'
import { withDb, inTransaction } from '../../../../kernel/context.ts'
import { db } from './data.ts'

/*
 * Admin pages of untrusted modules (decision 0011): forms described with fields in the sandbox package, rendered
 * by SHADE in the admin, for admins. What is saved goes to the module's own kv under `admin:<slug>`, where its
 * code reads it with `shade.kv.get('admin:<slug>')`. No module code runs in the admin.
 */

const linkOf = (plugin: string, page: SandboxAdminPage): UntrustedModulePageLink => ({
  plugin,
  slug: page.slug,
  title: page.title,
  icon: page.icon ?? 'i-lucide-puzzle'
})

const schemaOf = (page: SandboxAdminPage) =>
  buildEntrySchema({ fields: page.fields }, 'publish')

async function pageOf(ctx: ServiceContext, plugin: string, slug: string): Promise<SandboxAdminPage> {
  const [row] = await db(ctx).select({ manifest: untrustedModules.manifest }).from(untrustedModules).where(eq(untrustedModules.name, plugin))
  const page = row?.manifest.adminPages?.find(candidate => candidate.slug === slug)
  if (!page) throw notFound({ key: 'packages.errors.pageNotFound' }, 'Page not found')
  return page
}

/** The admin pages of untrusted modules that are on, for the sidebar. Permission: `packages.manage`. */
export async function listUntrustedModulePages(ctx: ServiceContext): Promise<UntrustedModulePageLink[]> {
  assertCan(ctx.actor, 'packages.manage')
  const rows = await db(ctx).select({ name: untrustedModules.name, manifest: untrustedModules.manifest }).from(untrustedModules).orderBy(asc(untrustedModules.name))
  return rows.filter(row => isInstalledModuleOn(row.name)).flatMap(row => (row.manifest.adminPages ?? []).map(page => linkOf(row.name, page)))
}

/** One admin page with its fields and what was saved. Permission: `packages.manage`. NOT_FOUND. */
export async function getUntrustedModulePage(ctx: ServiceContext, plugin: string, slug: string): Promise<UntrustedModulePage> {
  assertCan(ctx.actor, 'packages.manage')
  const page = await pageOf(ctx, plugin, slug)
  const kv = kvBridge()
  if (!kv) throw new Error('The kv part is not loaded, so no admin page values can be read')
  const stored = await kv.readAdminValue(ctx, plugin, adminPageKey(slug))
  return { ...linkOf(plugin, page), description: page.description ?? null, fields: page.fields, values: (stored?.value as Record<string, unknown> | undefined) ?? {}, updatedAt: stored?.updatedAt.toISOString() ?? null }
}

/**
 * Saves an admin page: its values, checked against its fields, into the module's kv.
 * - Permission: `packages.manage`. NOT_FOUND; VALIDATION with an issue per field; CONFLICT
 *   (`common.errors.changedMeanwhile`) when `baseUpdatedAt` is sent and the values were written since.
 * - Audit `packages.page`.
 */
export async function saveUntrustedModulePage(ctx: ServiceContext, plugin: string, slug: string, input: z.input<typeof SaveUntrustedModulePageInput>): Promise<UntrustedModulePage> {
  assertCan(ctx.actor, 'packages.manage')
  const { values, baseUpdatedAt } = parseInput(SaveUntrustedModulePageInput, input)
  const page = await pageOf(ctx, plugin, slug)
  const known = Object.fromEntries(page.fields.map(field => [field.name, values[field.name]]))
  const parsed = schemaOf(page).safeParse(known)
  if (!parsed.success) throw fromZodError(parsed.error, 'Check the fields', { key: 'packages.errors.checkFields' })
  const value = parsed.data as Record<string, unknown>
  await inTransaction(ctx, async (inTx) => {
    const tx = db(inTx)
    // An admin's save, not the module's: kept as a plain value of its own, whatever the key held, never expiring.
    const kv = kvBridge()
    if (!kv) throw new Error('The kv part is not loaded, so no admin page values can be saved')
    await kv.writeAdminValue(withDb(ctx, tx), plugin, adminPageKey(slug), value, baseUpdatedAt)
    await recordAudit(withDb(ctx, tx), ctx, { action: 'packages.page', targetType: 'package', targetId: plugin, summary: `Saved "${page.title.en}" of the ${plugin} plugin`, meta: { page: slug } })
  })
  return getUntrustedModulePage(ctx, plugin, slug)
}
