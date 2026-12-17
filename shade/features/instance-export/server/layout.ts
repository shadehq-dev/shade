import { requiredFilesPort } from '../../../kernel/service-ports.ts'
import { asModule, type ServiceContext } from '../../../kernel/context.ts'
import { entityExports } from '../../../kernel/entities/index.ts'
import { exportedEmailTemplates } from '../../../modules/email/email/server/index.ts'
import { listCollections } from '../../../modules/content/entries/shared/index.ts'
import { collectionSchemaOf, exportEntriesPage } from '../../../modules/content/entries/server/index.ts'
import { exportedMedia } from '../../../modules/media/media/server/index.ts'
import { moduleOwnedRows, moduleSettingsWithoutSecrets, moduleTables, type ExportedModule } from '../../../modules/packages/packages/server/index.ts'
import { listProviders, readProviderSettings } from '../../../kernel/providers/index.ts'
import { readSiteSettings } from '../../../modules/settings/settings/server/index.ts'
import { exportedTeamMembers } from '../../../modules/team/team/server/index.ts'
import type { InstanceExportScope } from '../shared/instance-export.ts'
import { entityFilePath, entityLines, holdsPersonalData } from './entities.ts'
import type { ModuleExportBody } from './manifest.ts'
import { db } from './data.ts'

/*
 * What goes where in an instance's export (decision 0007 points 11.2 to 11.4). `writeExport` writes every file through a
 * sink, in a fixed order, reading only through `ctx.db` (the export's snapshot): run twice, it writes the same files,
 * which is how the export is measured first and streamed after. Each kind's fields are an allow-list kept by the part
 * that owns it (`exportedTeamMembers`, `exportedMedia`, `exportEntriesPage`); settings come through their own schemas and
 * without secrets (point 3). RS5d: every registered entity is written from its declaration, one file each
 * (`entities/<module>/<entity>.ndjson`), read a page at a time as the entity's own module. A content export
 * (`scope: 'content'`, point 11.12) writes no person: no team, and no entity that holds personal data (accounts and
 * organisations among them); of each module only its settings without secrets.
 */

/** Where the export's files go: written now, or (a media original) read only when streamed. */
export interface ExportSink {
  write: (path: string, body: ModuleExportBody) => Promise<void>
  stored: (path: string, size: number, source: { exists: () => Promise<boolean>, read: () => Promise<Uint8Array | null> }) => Promise<void>
}

/** How many entries are read at a time. */
const PAGE = 200

/** JSON as the export writes it: indented, BigInt as text (a module's table may hold one). */
export function jsonText(value: unknown, indent?: number): string {
  return JSON.stringify(value, (_key, item: unknown) => (typeof item === 'bigint' ? item.toString() : item), indent)
}

/** One line of JSON each. */
async function* ndjson(rows: Iterable<unknown> | AsyncIterable<unknown>): AsyncGenerator<string> {
  for await (const row of rows) yield `${jsonText(row)}\n`
}

/** A JSON file a person can read. */
const prettyJson = (value: unknown) => `${jsonText(value, 2)}\n`

/** A module's own path under its folder: plain parts, no `..`. */
const PLUGIN_PATH = /^[\w.-]+(?:\/[\w.-]+)*$/
export function modulePathProblem(path: string): string | null {
  if (path.length > 120 || !PLUGIN_PATH.test(path) || path.split('/').some(part => part === '.' || part === '..')) return `"${path}" is not a path an export file may have: letters, digits, ".", "_" and "-" in parts split by "/", at most 120 characters`
  return null
}

const encoder = new TextEncoder()

/** A media original's name in the tar: its own, without anything unsafe, at most 100 bytes (a tar name's last part). */
export function mediaFileName(filename: string): string {
  // eslint-disable-next-line no-control-regex -- control characters are what is taken out
  let name = filename.replace(/[\\/\u0000-\u001F\u007F]/g, '_').trim()
  if (!name || name === '.' || name === '..') name = 'file'
  if (encoder.encode(name).length <= 100) return name
  const dot = name.lastIndexOf('.')
  const extension = dot > 0 && name.length - dot <= 10 ? name.slice(dot) : ''
  let base = [...name.slice(0, name.length - extension.length)]
  while (base.length && encoder.encode(base.join('') + extension).length > 100) base = base.slice(0, -1)
  return base.join('') + extension
}

/**
 * Writes every file of the export but its README and manifest, in their order. `scope: 'content'` leaves out every
 * file that holds people (`team.ndjson`, `accounts.ndjson`) and modules' data, keeping their settings.
 */
export async function writeExport(ctx: ServiceContext, sink: ExportSink, plugins: readonly ExportedModule[], scope: InstanceExportScope = 'instance'): Promise<void> {
  const handle = db(ctx)
  const site = await readSiteSettings(ctx)

  // collections/: every collection's declaration and entries (modules' too, point 4).
  for (const collection of [...listCollections()].sort((a, b) => a.slug.localeCompare(b.slug))) {
    await sink.write(`collections/${collection.slug}.schema.json`, prettyJson(collectionSchemaOf(collection.slug)))
    await sink.write(`collections/${collection.slug}.ndjson`, ndjson(entriesOf(ctx, collection.slug)))
  }

  // media/: the library, then each original that is in storage.
  await sink.write('media/media.ndjson', ndjson(mediaRows(ctx, site.languages.default)))
  for await (const { media, storageKey } of exportedMedia(ctx, site.languages.default)) {
    await sink.stored(`media/files/${media.id}/${mediaFileName(media.filename)}`, media.size, {
      exists: () => requiredFilesPort(ctx).exists(storageKey),
      read: () => requiredFilesPort(ctx).get(storageKey)
    })
  }

  if (scope === 'instance') {
    await sink.write('team.ndjson', ndjson(exportedTeamMembers(ctx)))
  }

  // entities/<module>/<entity>.ndjson: every registered entity from its declaration (RS5d), a content export only those
  // that hold no personal data.
  for (const entry of entityExports()) {
    if (scope === 'content' && holdsPersonalData(entry.entity)) continue
    await sink.write(entityFilePath(entry.entity), ndjson(entityLines(ctx, entry)))
  }

  // settings.json: the site's and each provider's, never a secret (they are stored apart), and the wording admins gave
  // core's emails (decision 0013 point 23).
  const providers: Record<string, unknown> = {}
  for (const provider of [...listProviders()].sort((a, b) => a.name.localeCompare(b.name))) providers[provider.name] = (await readProviderSettings(handle, provider.name)).settings
  await sink.write('settings.json', prettyJson({ site, providers, emailTemplates: await exportedEmailTemplates(ctx) }))

  // modules/<name>/: the module's own files (trusted, with `export`), or SHADE's default; a content export only its settings.
  for (const { plugin, untrusted } of plugins) {
    const folder = `modules/${plugin.name}`
    if (scope === 'content') {
      await sink.write(`${folder}/settings.json`, prettyJson(await moduleSettingsWithoutSecrets(ctx, plugin)))
      continue
    }
    if (plugin.export && !untrusted) {
      const written = new Set<string>()
      await plugin.export(asModule(ctx, plugin.name), async (path, body) => {
        const problem = modulePathProblem(path)
        if (problem) throw new Error(`${plugin.name}'s export: ${problem}`)
        if (written.has(path)) throw new Error(`${plugin.name}'s export wrote "${path}" twice`)
        written.add(path)
        await sink.write(`${folder}/${path}`, body)
      })
      continue
    }
    await sink.write(`${folder}/settings.json`, prettyJson(await moduleSettingsWithoutSecrets(ctx, plugin)))
    for (const table of moduleTables(plugin)) await sink.write(`${folder}/tables/${table.name}.ndjson`, ndjson(table.rows(handle)))
    for (const [table, rows] of Object.entries(await moduleOwnedRows(ctx, plugin))) await sink.write(`${folder}/core/${table}.ndjson`, ndjson(rows))
  }
}

async function* entriesOf(ctx: ServiceContext, slug: string): AsyncGenerator<unknown> {
  let after: string | null = null
  for (;;) {
    const page = await exportEntriesPage(ctx, slug, after, PAGE)
    yield* page
    if (page.length < PAGE) return
    after = page.at(-1)!.id
  }
}

async function* mediaRows(ctx: ServiceContext, defaultLanguage: string): AsyncGenerator<unknown> {
  for await (const { media } of exportedMedia(ctx, defaultLanguage)) yield media
}
