import { and, asc, eq, isNull } from 'drizzle-orm'
import type * as z from 'zod'
import type { ServiceContext } from '../../../kernel/context.ts'
import { fromZodError, notFound, parseInput } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { isPluginOn } from '../../../kernel/plugins/switch.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { type FieldDescriptor, buildEntrySchema, type CollectionConfig } from '../../entries/shared/index.ts'
import { adminPageKey, SaveUntrustedPluginPageInput, type SandboxAdminPage, type UntrustedPluginPage, type UntrustedPluginPageLink } from '../shared/untrusted.ts'
import { pluginKvData } from '../../kv/server/index.ts'
import { untrustedPlugins } from './untrusted.sql.ts'

/*
 * Admin pages of untrusted plugins (decision 0007): forms described with fields in the sandbox package, rendered
 * by SHADE in the admin, for admins. What is saved goes to the plugin's own kv under `admin:<slug>`, where its
 * code reads it with `shade.kv.get('admin:<slug>')`. No plugin code runs in the admin.
 */

const linkOf = (plugin: string, page: SandboxAdminPage): UntrustedPluginPageLink => ({
  plugin,
  slug: page.slug,
  title: page.title,
  icon: page.icon ?? 'i-lucide-puzzle'
})

const schemaOf = (page: SandboxAdminPage) =>
  buildEntrySchema({ slug: 'plugin-page', labels: { singular: 'Page', plural: 'Pages' }, fields: page.fields as unknown as FieldDescriptor[] } as unknown as CollectionConfig, 'publish')

async function pageOf(ctx: ServiceContext, plugin: string, slug: string): Promise<SandboxAdminPage> {
  const [row] = await ctx.db.select({ manifest: untrustedPlugins.manifest }).from(untrustedPlugins).where(eq(untrustedPlugins.name, plugin))
  const page = row?.manifest.adminPages?.find(candidate => candidate.slug === slug)
  if (!page) throw notFound({ key: 'pluginManager.errors.pageNotFound' }, 'Page not found')
  return page
}

/** The admin pages of untrusted plugins that are on, for the sidebar. Permission: `plugins.manage`. */
export async function listUntrustedPluginPages(ctx: ServiceContext): Promise<UntrustedPluginPageLink[]> {
  assertCan(ctx.actor, 'plugins.manage')
  const rows = await ctx.db.select({ name: untrustedPlugins.name, manifest: untrustedPlugins.manifest }).from(untrustedPlugins).orderBy(asc(untrustedPlugins.name))
  return rows.filter(row => isPluginOn(row.name)).flatMap(row => (row.manifest.adminPages ?? []).map(page => linkOf(row.name, page)))
}

/** One admin page with its fields and what was saved. Permission: `plugins.manage`. NOT_FOUND. */
export async function getUntrustedPluginPage(ctx: ServiceContext, plugin: string, slug: string): Promise<UntrustedPluginPage> {
  assertCan(ctx.actor, 'plugins.manage')
  const page = await pageOf(ctx, plugin, slug)
  const d = pluginKvData
  const [stored] = await ctx.db.select({ value: d.value }).from(d).where(and(eq(d.plugin, plugin), eq(d.key, adminPageKey(slug)), isNull(d.userId)))
  return { ...linkOf(plugin, page), description: page.description ?? null, fields: page.fields, values: (stored?.value as Record<string, unknown> | undefined) ?? {} }
}

/**
 * Saves an admin page: its values, checked against its fields, into the plugin's kv.
 * - Permission: `plugins.manage`. NOT_FOUND; VALIDATION with an issue per field.
 * - Audit `plugins.page`.
 */
export async function saveUntrustedPluginPage(ctx: ServiceContext, plugin: string, slug: string, input: z.input<typeof SaveUntrustedPluginPageInput>): Promise<UntrustedPluginPage> {
  assertCan(ctx.actor, 'plugins.manage')
  const { values } = parseInput(SaveUntrustedPluginPageInput, input)
  const page = await pageOf(ctx, plugin, slug)
  const known = Object.fromEntries(page.fields.map(field => [field.name, values[field.name]]))
  const parsed = schemaOf(page).safeParse(known)
  if (!parsed.success) throw fromZodError(parsed.error, 'Check the fields', { key: 'pluginManager.errors.checkFields' })
  const value = parsed.data as Record<string, unknown>
  const d = pluginKvData
  await ctx.db.transaction(async (tx) => {
    // An admin's save, not the plugin's: kept as a plain value of its own, whatever the key held, never expiring.
    await tx.insert(d).values({ plugin, key: adminPageKey(slug), value })
      .onConflictDoUpdate({ target: [d.plugin, d.key], set: { value, counter: null, userId: null, expiresAt: null, updatedAt: new Date() } })
    await recordAudit(tx, ctx, { action: 'plugins.page', targetType: 'plugin', targetId: plugin, summary: `Saved "${page.title.en}" of the ${plugin} plugin`, meta: { page: slug } })
  })
  return getUntrustedPluginPage(ctx, plugin, slug)
}
