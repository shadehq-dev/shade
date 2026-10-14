import { and, asc, eq } from 'drizzle-orm'
import type * as z from 'zod'
import type { ServiceContext } from '../../../platform/context'
import { tables } from '../../../platform/db'
import { fromZodError, notFound, parseInput } from '../../../platform/errors'
import { assertCan } from '../../../platform/permissions'
import { isPluginOn } from '../../../platform/plugins/switch'
import { recordAudit } from '../../audit/server/audit'
import { buildEntrySchema, type CollectionConfig } from '../../entries/shared'
import type { FieldDescriptor } from '../../entries/shared/fields'
import { adminPageKey, SaveUploadedPluginPageInput, type UploadAdminPage, type UploadedPluginPage, type UploadedPluginPageLink } from '../shared/uploads'

/*
 * Admin pages of uploaded plugins (decision 0040, point 3): forms described with fields in the plugin file, rendered
 * by SHADE in the admin, for admins. What is saved goes to the plugin's own storage under `admin:<slug>`, where its
 * code reads it with `shade.storage.get('admin:<slug>')`. No plugin code runs in the admin.
 */

const linkOf = (plugin: string, page: UploadAdminPage): UploadedPluginPageLink => ({
  plugin,
  slug: page.slug,
  title: page.title,
  icon: page.icon ?? 'i-lucide-puzzle'
})

const schemaOf = (page: UploadAdminPage) =>
  buildEntrySchema({ slug: 'plugin-page', labels: { singular: 'Page', plural: 'Pages' }, fields: page.fields as unknown as FieldDescriptor[] } as unknown as CollectionConfig, 'publish')

async function pageOf(ctx: ServiceContext, plugin: string, slug: string): Promise<UploadAdminPage> {
  const [row] = await ctx.db.select({ manifest: tables.uploadedPlugins.manifest }).from(tables.uploadedPlugins).where(eq(tables.uploadedPlugins.name, plugin))
  const page = row?.manifest.adminPages?.find(candidate => candidate.slug === slug)
  if (!page) throw notFound('Page not found')
  return page
}

/** The admin pages of uploaded plugins that are on, for the sidebar. Permission: `plugins.manage`. */
export async function listUploadedPluginPages(ctx: ServiceContext): Promise<UploadedPluginPageLink[]> {
  assertCan(ctx.actor, 'plugins.manage')
  const rows = await ctx.db.select({ name: tables.uploadedPlugins.name, manifest: tables.uploadedPlugins.manifest }).from(tables.uploadedPlugins).orderBy(asc(tables.uploadedPlugins.name))
  return rows.filter(row => isPluginOn(row.name)).flatMap(row => (row.manifest.adminPages ?? []).map(page => linkOf(row.name, page)))
}

/** One admin page with its fields and what was saved. Permission: `plugins.manage`. NOT_FOUND. */
export async function getUploadedPluginPage(ctx: ServiceContext, plugin: string, slug: string): Promise<UploadedPluginPage> {
  assertCan(ctx.actor, 'plugins.manage')
  const page = await pageOf(ctx, plugin, slug)
  const d = tables.uploadedPluginData
  const [stored] = await ctx.db.select({ value: d.value }).from(d).where(and(eq(d.plugin, plugin), eq(d.key, adminPageKey(slug))))
  return { ...linkOf(plugin, page), description: page.description ?? null, fields: page.fields, values: (stored?.value as Record<string, unknown> | undefined) ?? {} }
}

/**
 * Saves an admin page: its values, checked against its fields, into the plugin's storage.
 * - Permission: `plugins.manage`. NOT_FOUND; VALIDATION with an issue per field.
 * - Audit `plugins.page`.
 */
export async function saveUploadedPluginPage(ctx: ServiceContext, plugin: string, slug: string, input: z.input<typeof SaveUploadedPluginPageInput>): Promise<UploadedPluginPage> {
  assertCan(ctx.actor, 'plugins.manage')
  const { values } = parseInput(SaveUploadedPluginPageInput, input)
  const page = await pageOf(ctx, plugin, slug)
  const known = Object.fromEntries(page.fields.map(field => [field.name, values[field.name]]))
  const parsed = schemaOf(page).safeParse(known)
  if (!parsed.success) throw fromZodError(parsed.error, 'Check the fields')
  const value = parsed.data as Record<string, unknown>
  const d = tables.uploadedPluginData
  await ctx.db.transaction(async (tx) => {
    await tx.insert(d).values({ plugin, key: adminPageKey(slug), value })
      .onConflictDoUpdate({ target: [d.plugin, d.key], set: { value, updatedAt: new Date() } })
    await recordAudit(tx, ctx, { action: 'plugins.page', targetType: 'plugin', targetId: plugin, summary: `Saved "${page.title.en}" of the ${plugin} plugin`, meta: { page: slug } })
  })
  return getUploadedPluginPage(ctx, plugin, slug)
}
