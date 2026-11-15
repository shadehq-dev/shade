import { withDb, type ServiceContext } from '../../../kernel/context.ts'
import { openSnapshot, type Snapshot } from '../../../kernel/db/snapshot.ts'
import { forbidden } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { whenStreamEnds } from '../../../kernel/tickets.ts'
import { SHADE_VERSION } from '../../../kernel/version.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { exportedPlugins } from '../../plugin-manager/server/index.ts'
import { INSTANCE_EXPORT_FORMAT } from '../shared/instance-export.ts'
import { hostOf, manifestFor, type InstanceExport } from './export.ts'
import { writeExport, type ExportSink } from './layout.ts'
import { exportSize, measure, streamExport, type ExportPlan } from './stream.ts'

/*
 * A content export (decision 0003 point 11.12): an instance's content and settings without any person, for a developer's
 * machine (Shade Desk's pull) or another instance. The same format as the instance's export (`shade-export/1`, its
 * manifest's `scope` is `content`), from the same allow-lists, in one snapshot, measured then streamed. It holds no team,
 * users or form submissions, no secret, and of each plugin only its settings without secrets. The console only
 * (`export --content`): an operator with the server's environment, so no signing in again and no email; audited.
 */

/** What the audit entry says a content export holds. */
export interface ContentExportParts {
  files: number
  collections: number
  entries: number
  media: number
  missingMedia: number
  plugins: string[]
}

/**
 * Starts a content export (decision 0003 point 11.12).
 * - Permission: `instance.export`, from the console only (`via: 'cli'`): FORBIDDEN from anywhere else.
 * - Measures every file in one snapshot, audits (`instance.export` with `scope: 'content'`, its size and parts), then
 *   gives the `.tar` from the same snapshot; the snapshot is given back when the body ends, fails or is dropped.
 */
export async function startContentExport(ctx: ServiceContext): Promise<InstanceExport & { parts: ContentExportParts }> {
  assertCan(ctx.actor, 'instance.export')
  if (ctx.via !== 'cli') throw forbidden({ key: 'common.errors.forbidden' }, 'A content export is made with the console\'s export --content only')
  let snapshot: Snapshot | null = null
  try {
    snapshot = await openSnapshot(ctx.db, 'a content export')
    const inSnapshot = withDb(ctx, snapshot.tx)
    const plugins = await exportedPlugins(inSnapshot.db)
    const write = (sink: ExportSink) => writeExport(inSnapshot, sink, plugins, 'content')
    const plan = await measure(write)
    const { createdAt, address, site, manifestOf, manifestBytes } = await manifestFor(inSnapshot, 'content', plugins, plan)
    const readme = new TextEncoder().encode(contentExportReadme(address, site.siteName, createdAt))
    const bytes = exportSize(readme, plan, manifestBytes)
    const parts = partsOf(plan, plugins.map(({ plugin }) => plugin.name))

    await recordAudit(ctx.db, ctx, {
      action: 'instance.export',
      targetType: 'instance',
      summary: `Exported the content and settings (${parts.files} files)`,
      meta: { scope: 'content', bytes, parts }
    })

    const opened = snapshot
    return {
      filename: `${hostOf(address)}-content-${createdAt.slice(0, 10)}.tar`,
      bytes,
      parts,
      body: whenStreamEnds(streamExport(write, plan, readme, manifestOf, manifestBytes), () => opened.close())
    }
  } catch (error) {
    snapshot?.close()
    throw error
  }
}

function partsOf(plan: ExportPlan, plugins: string[]): ContentExportParts {
  const entries = plan.files.filter(file => file.path.startsWith('collections/') && file.path.endsWith('.ndjson'))
  return {
    files: plan.files.length + 2,
    collections: entries.length,
    entries: entries.reduce((total, file) => total + (file.rows ?? 0), 0),
    media: plan.files.find(file => file.path === 'media/media.ndjson')?.rows ?? 0,
    missingMedia: plan.missing.size,
    plugins
  }
}

/** The content export's README: what each file holds, and that no person and no secret is in it. */
export function contentExportReadme(address: string | null, siteName: string, createdAt: string): string {
  return `# A content export of a SHADE instance

${siteName}${address ? ` (${address})` : ''}, exported on ${createdAt} by SHADE ${SHADE_VERSION}.
It holds the instance's content and settings, and no person: no team members, users or form submissions. Load it into
an empty instance with \`node console/import.mjs --content <file>\`.

## What is in it

- \`manifest.json\`: the format (\`${INSTANCE_EXPORT_FORMAT}\`, scope \`content\`), SHADE's version, the instance's address,
  its languages, when it was made, the installed plugins, and every file with its size, its rows and its SHA-256. It
  comes last.
- \`collections/<collection>.schema.json\`: a collection's fields, as it declares them. Forms are the \`forms\` collection.
- \`collections/<collection>.ndjson\`: one entry a line: its id, status, times, its published data in the default
  language (\`data\`), the other languages' text (\`translations\`), and the draft when it differs (\`draft\`). Relations
  and media are ids. Only the current versions, not their history.
- \`media/media.ndjson\`: one item of the media library a line (id, filename, type, size, alt text per language), and
  \`media/files/<id>/<filename>\`: each original. Smaller versions are left out: they can be made again.
- \`settings.json\`: the site's settings and those of email, payments and user accounts.
- \`plugins/<plugin>/settings.json\`: each plugin's settings.

NDJSON is JSON with one value a line. Every time is in UTC.

## What is not in it

The team, users, form submissions, plugins' own data (their tables, kv and private files), passwords, sessions,
passkeys, two-factor secrets, API and program tokens, every setting marked secret, the server's keys and environment,
the audit log, the error log and the history of entries.
`
}
