import { createHash } from 'node:crypto'
import { getTableName } from 'drizzle-orm'
import { recordAudit } from '../../../kernel/events/index.ts'
import * as z from 'zod'
import { stableJson } from '../../../kernel/canonical-json.ts'
import { type ServiceContext, inTransaction } from '../../../kernel/context.ts'
import { entityExportOf } from '../../../kernel/entities/index.ts'
import { conflict, forbidden, isShadeError, validation } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { updateEmailTemplate } from '../../../modules/email/email/server/index.ts'
import { listCollections, tableName } from '../../../modules/content/entries/shared/index.ts'
import { collectionSchemaOf, entryIdsPage, importEntryContent, importEntryShell, type ExportedEntry } from '../../../modules/content/entries/server/index.ts'
import { installedModules } from '../../../kernel/modules/loader.ts'
import { exportedMedia, importMedia } from '../../../modules/media/media/server/index.ts'
import { followPublicPaths } from '../../../modules/content/paths/server/index.ts'
import { exportedModules, updateModuleSettings } from '../../../modules/packages/packages/server/index.ts'
import { listProviders } from '../../../kernel/providers/index.ts'
import { updateSettings } from '../../../modules/settings/settings/server/index.ts'
import { INSTANCE_EXPORT_FORMAT } from '../shared/instance-export.ts'
import { entityFilePath, EntityLine, entityTableEmpty, holdsPersonalData, importEntityLines } from './entities.ts'
import { mediaFileName } from './layout.ts'
import { db } from './data.ts'
import { sampleItems } from './sample-items.sql.ts'

/*
 * Loading a content export into an empty instance (decision 0007 point 11.12): the console's `import --content`. Nothing
 * is written until the whole file was checked: every file's size and SHA-256 against `manifest.json`, no file it does
 * not list, the export's modules installed here and each collection's fields as the export declares them. Then, in one
 * transaction: the media (through the media service: checked, stripped, variants made again), the site's settings, the
 * providers' settings, the wording of core's emails, the modules' settings (each through its own service; one it refuses is left as it is and listed), and
 * the entries in two passes (their relations point at each other). The public paths are worked out after it commits.
 * A stored media file of a failed import stays in storage: start again from an emptied instance.
 */

/**
 * What a content export's source gives: every file's path in the tar, its size, its bytes whole (`read`, for the small
 * files and one media original at a time) and in pieces (`stream`, for hashing and reading the lines of files that may
 * be hundreds of megabytes).
 */
export interface ContentImportSource {
  paths: readonly string[]
  size: (path: string) => number
  read: (path: string) => Promise<Uint8Array>
  stream: (path: string) => AsyncIterable<Uint8Array>
}

/** What the import loaded, and the settings it left as they were, with why. */
export interface ContentImportResult {
  collections: number
  entries: number
  media: number
  /** RS5d: the entity files it read back, and their rows. */
  entities: number
  entityRows: number
  /** `<provider or module>: <why>` for settings their service refused: left as they were here. */
  settingsLeft: string[]
  /** The modules the export says were on, by name: switching them on is left to the operator. */
  modulesOn: string[]
  /** RS6f: set when a flavour's sample content was imported: the flavour and how many rows were marked in `sample_items`. */
  sample?: { flavour: string, items: number }
}

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/)
const ContentManifest = z.object({
  // RS5d: `shade-export/2`; there is no reader for `shade-export/1`.
  format: z.literal(INSTANCE_EXPORT_FORMAT),
  scope: z.literal('content'),
  shadeVersion: z.string(),
  address: z.string().nullable(),
  createdAt: z.string(),
  languages: z.object({ default: z.string(), others: z.array(z.string()) }),
  plugins: z.array(z.object({ name: z.string(), version: z.string(), trusted: z.boolean(), enabled: z.boolean() })),
  missingMedia: z.array(z.string()),
  /** RS5d: the personal marks; a content export holds none. */
  personal: z.array(z.object({ path: z.string(), fields: z.array(z.object({ name: z.string(), kind: z.string() })) })).default([]),
  files: z.array(z.object({ path: z.string().max(300), bytes: z.number().int().nonnegative(), rows: z.number().int().nullable(), sha256: Sha256 }))
})
type ContentManifest = z.infer<typeof ContentManifest>

const Translations = z.record(z.string(), z.record(z.string(), z.unknown()))
const EntryLine = z.object({
  id: z.string(),
  status: z.enum(['draft', 'published']),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
  publishedAt: z.iso.datetime({ offset: true }).nullable(),
  data: z.record(z.string(), z.unknown()),
  translations: Translations,
  draft: z.object({ data: z.record(z.string(), z.unknown()), translations: Translations }).optional()
})
const MediaLine = z.object({
  id: z.string(),
  filename: z.string().max(300),
  type: z.string(),
  size: z.number().int().nonnegative(),
  alt: z.record(z.string(), z.string()),
  createdAt: z.iso.datetime({ offset: true })
})
const SettingsFile = z.object({
  site: z.record(z.string(), z.unknown()),
  providers: z.record(z.string(), z.record(z.string(), z.unknown())),
  /** The wording admins gave core's emails (decision 0013 point 23). */
  emailTemplates: z.array(z.object({ template: z.string(), language: z.string(), subject: z.string(), body: z.string() })).default([])
})

const NOT_EMPTY = { key: 'instanceExport.errors.notEmpty' }
const refused = (message: string) => validation({ key: 'common.errors.invalidInput' }, `Not imported: ${message}`)
const decoder = new TextDecoder()
const jsonOf = async (source: ContentImportSource, path: string): Promise<unknown> => JSON.parse(decoder.decode(await source.read(path)))
async function linesOf<T>(source: ContentImportSource, path: string, schema: z.ZodType<T>): Promise<T[]> {
  const rows: T[] = []
  let index = 0
  const take = (line: string) => {
    index++
    if (!line) return
    const parsed = schema.safeParse(JSON.parse(line))
    if (!parsed.success) throw refused(`line ${index} of ${path} is not what a content export holds there`)
    rows.push(parsed.data)
  }
  // A line at a time, so the file is never held whole (nor decoded whole, nor split whole).
  const pieces = new TextDecoder()
  let rest = ''
  for await (const chunk of source.stream(path)) {
    const lines = (rest + pieces.decode(chunk, { stream: true })).split('\n')
    rest = lines.pop()!
    lines.forEach(take)
  }
  take(rest + pieces.decode())
  return rows
}

async function hashOf(chunks: AsyncIterable<Uint8Array>): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of chunks) hash.update(chunk)
  return hash.digest('hex')
}

/** Every file as the manifest lists it, byte for byte, and nothing else. */
async function checkFiles(source: ContentImportSource, manifest: ContentManifest): Promise<void> {
  const listed = new Set(manifest.files.map(file => file.path))
  const extra = source.paths.filter(path => path !== 'README.md' && path !== 'manifest.json' && !listed.has(path))
  if (extra.length) throw refused(`the file holds what its manifest does not list: ${extra.slice(0, 5).join(', ')}`)
  for (const file of manifest.files) {
    if (!source.paths.includes(file.path)) throw refused(`${file.path} is missing`)
    if (source.size(file.path) !== file.bytes) throw refused(`${file.path} is not the size its manifest says`)
    if (await hashOf(source.stream(file.path)) !== file.sha256) throw refused(`${file.path} is not what its manifest says (SHA-256)`)
  }
}

/**
 * Loads a content export into this instance (decision 0007 point 11.12).
 * - Permission: `instance.import` (the admin role only), from the console only (`via: 'cli'`): FORBIDDEN otherwise.
 * - VALIDATION, before anything is written, for a file that is not a content export of this format, one whose files
 *   differ from its manifest, a module of the export that is not installed here, a collection whose fields differ, or
 *   media without their original. CONFLICT unless every collection and the media library are empty.
 * - Then, in one transaction: media, site settings, providers' settings, entries, modules' settings; audited
 *   `instance.import` with what it loaded and where the export came from.
 */
export async function importContent(ctx: ServiceContext, source: ContentImportSource): Promise<ContentImportResult> {
  assertCan(ctx.actor, 'instance.import')
  if (ctx.via !== 'cli') throw forbidden({ key: 'common.errors.forbidden' }, 'A content export is loaded with the console\'s import --content only')
  return loadBundle(ctx, source)
}

/**
 * Imports a flavour's sample content (batch RS6f): the same checks and the same path as a content export, and every
 * imported row — each entry, media item and entity row — is also listed in `sample_items`, so "Remove sample content"
 * deletes exactly those. The permission is the caller's: the module manager checks `packages.manage`
 * (`modules/packages/packages/server/sample.ts`) before it calls this.
 */
export async function importSampleBundle(ctx: ServiceContext, source: ContentImportSource, flavour: string): Promise<ContentImportResult> {
  return loadBundle(ctx, source, { flavour })
}

/** The module a collection belongs to: the installed module whose manifest lists it (`core` for a built-in one). */
const collectionModuleOf = (slug: string): string => installedModules().find(module => module.collections?.some(collection => collection.slug === slug))?.name ?? 'core'

async function loadBundle(ctx: ServiceContext, source: ContentImportSource, mark?: { flavour: string }): Promise<ContentImportResult> {
  if (!source.paths.includes('manifest.json')) throw refused('the file has no manifest.json: it is not an export of SHADE')
  const parsed = ContentManifest.safeParse(await jsonOf(source, 'manifest.json'))
  if (!parsed.success) throw refused(`its manifest.json is not a content export's (${INSTANCE_EXPORT_FORMAT}, scope "content")`)
  const manifest = parsed.data
  await checkFiles(source, manifest)
  if (manifest.missingMedia.length) throw refused(`the export lists media without their original file: ${manifest.missingMedia.join(', ')}`)

  const here = new Set((await exportedModules(ctx)).map(({ plugin }) => plugin.name))
  const missing = manifest.plugins.filter(plugin => !here.has(plugin.name)).map(plugin => plugin.name)
  if (missing.length) throw refused(`these plugins of the export are not installed here: ${missing.join(', ')}`)
  const slugs = manifest.files.map(file => /^collections\/(.+)\.schema\.json$/.exec(file.path)?.[1]).filter((slug): slug is string => !!slug)
  for (const slug of slugs) {
    const ours = collectionSchemaOf(slug)
    if (!ours) throw refused(`the collection ${slug} does not exist here`)
    if (stableJson(ours) !== stableJson(await jsonOf(source, `collections/${slug}.schema.json`))) throw refused(`the collection ${slug} has other fields here than in the export`)
  }
  for (const collection of listCollections()) {
    if ((await entryIdsPage(ctx, collection.slug, null, 1)).length) throw conflict(NOT_EMPTY, `Not imported: this instance is not empty (${collection.slug} has entries). Import into an empty instance.`)
  }
  const library = exportedMedia(ctx, manifest.languages.default)
  const first = await library.next()
  await library.return(undefined)
  if (!first.done) throw conflict(NOT_EMPTY, 'Not imported: this instance is not empty (its media library has items). Import into an empty instance.')

  // RS5d: the entity files, each its registered entity's declaration here; a content export holds no personal data.
  const entityPaths = manifest.files.map(file => /^entities\/(.+)\/(.+)\.ndjson$/.exec(file.path) ?? null)
    .map((match, index) => match ? { path: manifest.files[index]!.path, module: match[1]!, name: match[2]! } : null)
    .filter((entry): entry is { path: string, module: string, name: string } => !!entry)
  const entityFiles = new Map<string, z.infer<typeof EntityLine>[]>()
  for (const { path, module, name } of entityPaths) {
    const entry = entityExportOf(module, name)
    if (!entry) throw refused(`the entity ${module}/${name} is not registered here`)
    if (holdsPersonalData(entry.entity)) throw refused(`the entity ${module}/${name} holds personal data: a content export holds no person`)
    entityFiles.set(path, await linesOf(source, path, EntityLine))
    if (!await entityTableEmpty(ctx, entry)) throw conflict(NOT_EMPTY, `Not imported: this instance is not empty (${module}/${name} has rows). Import into an empty instance.`)
  }

  const entries = new Map<string, ExportedEntry[]>()
  for (const slug of slugs) entries.set(slug, await linesOf(source, `collections/${slug}.ndjson`, EntryLine) as ExportedEntry[])
  const media = source.paths.includes('media/media.ndjson') ? await linesOf(source, 'media/media.ndjson', MediaLine) : []
  const settings = SettingsFile.safeParse(await jsonOf(source, 'settings.json'))
  if (!settings.success) throw refused('its settings.json is not what a content export holds')
  const settingsLeft: string[] = []
  /** A setting's own service refusing it: left as it is here, and said. */
  const leaveIfRefused = async (name: string, save: () => Promise<unknown>) => {
    try {
      await save()
    } catch (error) {
      if (!isShadeError(error)) throw error
      settingsLeft.push(`${name}: ${error.message}`)
    }
  }

  let marked = 0
  const result = await inTransaction(ctx, async (txCtx) => {
    const tx = db(txCtx)
    const inTx = txCtx
    for (const item of media) {
      const path = `media/files/${item.id}/${mediaFileName(item.filename)}`
      if (!source.paths.includes(path)) throw refused(`the original of media ${item.id} is missing`)
      await importMedia(inTx, item, await source.read(path), manifest.languages.default)
    }
    await updateSettings(inTx, settings.data.site as never)
    // A provider after those it depends on (accounts after email).
    const providers = [...listProviders()].sort((a, b) => (a.dependsOn?.length ?? 0) - (b.dependsOn?.length ?? 0) || a.name.localeCompare(b.name))
    for (const provider of providers) {
      const values = settings.data.providers[provider.name]
      if (provider.importSettings && values && Object.keys(values).length) await leaveIfRefused(provider.name, () => provider.importSettings!(inTx, values))
    }
    for (const { template, language, subject, body } of settings.data.emailTemplates) {
      await leaveIfRefused(`the ${template} email (${language})`, () => updateEmailTemplate(inTx, template, language, { subject, body }))
    }
    // RS6f: every imported row is marked as sample content when the caller is a sample import.
    const marks: { module: string, table: string, rowId: string }[] = []
    for (const item of media) marks.push({ module: 'media', table: 'media', rowId: item.id })
    for (const [slug, rows] of entries) for (const entry of rows) {
      await importEntryShell(inTx, tx, slug, entry)
      marks.push({ module: collectionModuleOf(slug), table: tableName(slug), rowId: entry.id })
    }
    for (const [slug, rows] of entries) for (const entry of rows) await importEntryContent(inTx, tx, slug, entry)
    // RS5d: the entity files, read back into their main tables from their declarations.
    let entityRows = 0
    for (const { module, name } of entityPaths) {
      const entry = entityExportOf(module, name)!
      const lines = entityFiles.get(entityFilePath(entry.entity))!
      entityRows += await importEntityLines(inTx, entry, lines)
      for (const line of lines) marks.push({ module, table: getTableName(entry.table), rowId: line.id })
    }
    if (mark) {
      marked = marks.length
      await tx.insert(sampleItems).values(marks.map(row => ({ flavour: mark.flavour, ...row })))
    }
    for (const { name } of manifest.plugins) {
      const path = `modules/${name}/settings.json`
      if (!source.paths.includes(path)) continue
      const values = await jsonOf(source, path)
      if (values && typeof values === 'object' && Object.keys(values).length) await leaveIfRefused(name, () => updateModuleSettings(inTx, name, { values: values as Record<string, unknown> }))
    }
    const loaded = { collections: slugs.length, entries: [...entries.values()].reduce((total, rows) => total + rows.length, 0), media: media.length, entities: entityPaths.length, entityRows }
    await recordAudit(txCtx, ctx, {
      action: 'instance.import',
      targetType: 'instance',
      summary: mark
        ? `Loaded the ${mark.flavour} flavour's sample content (${loaded.entries} entries, ${loaded.media} media items, ${loaded.entityRows} entity rows; ${marks.length} rows marked)`
        : `Loaded a content export (${loaded.entries} entries, ${loaded.media} media items, ${loaded.entityRows} entity rows)`,
      meta: { ...loaded, settingsLeft, ...(mark ? { sample: mark.flavour, marked: marks.length } : { from: manifest.address, exportedAt: manifest.createdAt, shadeVersion: manifest.shadeVersion }) }
    })
    return loaded
  })
  await followPublicPaths(ctx)
  return { ...result, settingsLeft, modulesOn: manifest.plugins.filter(plugin => plugin.enabled).map(plugin => plugin.name), ...(mark ? { sample: { flavour: mark.flavour, items: marked } } : {}) }
}
