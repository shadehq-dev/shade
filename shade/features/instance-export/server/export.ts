import * as z from 'zod'
import { withDb, type ServiceContext } from '../../../kernel/context.ts'
import { openSnapshot, type Snapshot } from '../../../kernel/db/snapshot.ts'
import { SHADE_VERSION } from '../../../kernel/version.ts'
import { composeEmail } from '../../email/server/index.ts'
import { exportedPlugins, type ExportedPlugin } from '../../plugin-manager/server/index.ts'
import { readSiteSettings } from '../../settings/server/index.ts'
import type { DataProducer } from '../../team/server/index.ts'
import { INSTANCE_EXPORT_FORMAT, type InstanceExportFile, type InstanceExportManifest, type InstanceExportScope } from '../shared/instance-export.ts'
import { jsonText, writeExport, type ExportSink } from './layout.ts'
import { exportSize, measure, streamExport, type ExportPlan } from './stream.ts'

/*
 * Exporting an instance (decision 0003, points 11.1 to 11.6): the producer `instance` of the one way a copy of the
 * instance's data leaves it (the team's `take-data.ts`: signing in again, the ticket, the limits, the audit entry and the
 * email). An admin (`instance.export`, the admin role only, never a custom role's, a token's, a plugin's or MCP's) takes
 * it. The export reads the instance in one snapshot (a read-only transaction in `repeatable read`): once to measure
 * every file, then again as the `.tar` the browser saves, each file checked against the first pass. The audit entry
 * holds which parts it has. The file is not encrypted and holds personal data: the screen and the email say so.
 */

/** A content export, as the console streams it (point 11.12). */
export interface InstanceExport {
  filename: string
  /** The exact size of the `.tar`. */
  bytes: number
  body: AsyncIterable<Uint8Array>
}

/** What the audit entry and the email say the export holds (decision 0003 point 11.6). */
export interface InstanceExportParts {
  files: number
  collections: number
  entries: number
  media: number
  missingMedia: number
  forms: number
  submissions: number
  teamMembers: number
  users: number
  plugins: string[]
}

/**
 * The instance export as a copy an admin takes (decision 0003 points 11.1 to 11.6): action `instance.export`, no
 * options. It measures every file in one snapshot; the audit entry holds its parts (`parts`), the email its size and
 * counts. The body is the `.tar`, streamed from the same snapshot; a file that differs from what was measured ends it
 * with an error. The snapshot is given back when the body ends, fails or is dropped.
 */
export const instanceDataProducer: DataProducer<Record<string, never>> = {
  kind: 'instance',
  action: 'instance.export',
  source: 'instance-export',
  options: z.strictObject({}),
  prepare: async (ctx) => {
    let snapshot: Snapshot | null = null
    try {
      snapshot = await openSnapshot(ctx.db, 'an instance export')
      const inSnapshot = withDb(ctx, snapshot.tx)
      const plugins = await exportedPlugins(inSnapshot.db)
      const write = (sink: ExportSink) => writeExport(inSnapshot, sink, plugins)
      const plan = await measure(write)

      const { createdAt, address, site, manifestOf, manifestBytes } = await manifestFor(inSnapshot, 'instance', plugins, plan)
      const readme = new TextEncoder().encode(exportReadme(address, site.siteName, createdAt))
      const bytes = exportSize(readme, plan, manifestBytes)
      const parts = partsOf(plan, plugins)
      const opened = snapshot
      return {
        filename: `${hostOf(address)}-export-${createdAt.slice(0, 10)}.tar`,
        contentType: 'application/x-tar',
        bytes,
        body: streamExport(write, plan, readme, manifestOf, manifestBytes),
        audit: { targetType: 'instance', summary: `Exported the instance (${parts.files} files)`, meta: { parts } },
        email: (db, language, about) => composeEmail(db, 'alerts.instance-exported', language, {
          ...about,
          size: megabytes(bytes),
          entries: String(parts.entries),
          media: String(parts.media),
          submissions: String(parts.submissions),
          teamMembers: String(parts.teamMembers),
          users: String(parts.users)
        }),
        close: () => opened.close()
      }
    } catch (error) {
      snapshot?.close()
      throw error
    }
  }
}

/**
 * The export's `manifest.json`, made from the files' hashes once they are streamed, and its size, known before: a hash
 * is always 64 characters. Read in the export's snapshot.
 */
export async function manifestFor(inSnapshot: ServiceContext, scope: InstanceExportScope, plugins: readonly ExportedPlugin[], plan: ExportPlan) {
  const createdAt = new Date().toISOString()
  const site = await readSiteSettings(inSnapshot.db)
  const address = inSnapshot.adminUrl ?? inSnapshot.apiUrl ?? null
  const manifestOf = (files: InstanceExportFile[]): Uint8Array => new TextEncoder().encode(`${jsonText({
    format: INSTANCE_EXPORT_FORMAT,
    scope,
    shadeVersion: SHADE_VERSION,
    address,
    siteUrl: site.siteUrl,
    languages: { default: site.languages.default, others: site.languages.others.map(other => other.code) },
    createdAt,
    plugins: plugins.map(({ plugin, untrusted, enabled }) => ({ name: plugin.name, version: plugin.version, trusted: !untrusted, enabled })),
    missingMedia: [...plan.missing].map(path => path.split('/')[2]!),
    files
  } satisfies InstanceExportManifest, 2)}\n`)
  const manifestBytes = manifestOf(plan.files.map(file => ({ path: file.path, bytes: file.bytes, rows: file.rows, sha256: '0'.repeat(64) }))).length
  return { createdAt, address, site, manifestOf, manifestBytes }
}

/** The host of the instance's address, for the file's name; `shade` without one. */
export function hostOf(address: string | null): string {
  try {
    return address ? new URL(address).hostname.replace(/[^a-z0-9.-]/gi, '-') : 'shade'
  } catch {
    return 'shade'
  }
}

/** The counts of what the export holds, from the first pass. */
function partsOf(plan: ExportPlan, plugins: readonly ExportedPlugin[]): InstanceExportParts {
  const rowsIn = (match: (path: string) => boolean) => plan.files.filter(file => match(file.path)).reduce((total, file) => total + (file.rows ?? 0), 0)
  return {
    files: plan.files.length + 2,
    collections: plan.files.filter(file => file.path.startsWith('collections/') && file.path.endsWith('.ndjson')).length,
    entries: rowsIn(path => path.startsWith('collections/') && path.endsWith('.ndjson')),
    media: rowsIn(path => path === 'media/media.ndjson'),
    missingMedia: plan.missing.size,
    forms: plan.files.filter(file => file.path.startsWith('forms/') && file.path.endsWith('.ndjson')).length,
    submissions: rowsIn(path => path.startsWith('forms/') && path.endsWith('.ndjson')),
    teamMembers: rowsIn(path => path === 'team.ndjson'),
    users: rowsIn(path => path === 'users.ndjson'),
    plugins: plugins.map(({ plugin }) => plugin.name)
  }
}

/** The `.tar`'s README: what each file holds, and that nothing secret is in it. */
export function exportReadme(address: string | null, siteName: string, createdAt: string): string {
  return `# An export of a SHADE instance

${siteName}${address ? ` (${address})` : ''}, exported on ${createdAt} by SHADE ${SHADE_VERSION}.
This file is not encrypted and holds personal data: names and email addresses of the team and of users, and what
visitors sent through forms. Keep it as you would keep that data.

It is the instance's content in files any program can read, to take it to another system. It is not a backup: an
instance comes back from its encrypted backup, not from this file.

## What is in it

- \`manifest.json\`: the format (\`${INSTANCE_EXPORT_FORMAT}\`), SHADE's version, the instance's address, its languages,
  when it was made, the installed plugins, and every file with its size, its rows and its SHA-256. It comes last.
- \`collections/<collection>.schema.json\`: a collection's fields, as it declares them.
- \`collections/<collection>.ndjson\`: one entry a line: its id, status, times, its published data in the default
  language (\`data\`), the other languages' text (\`translations\`), and the draft when it differs (\`draft\`). Relations
  and media are ids. Only the current versions, not their history.
- \`media/media.ndjson\`: one item of the media library a line (id, filename, type, size, alt text per language), and
  \`media/files/<id>/<filename>\`: each original. Smaller versions are left out: they can be made again.
- \`forms/<form id>.ndjson\` and \`forms/<form id>.csv\`: each form's submissions, as NDJSON and as a spreadsheet.
- \`team.ndjson\` and \`users.ndjson\`: name, email address, roles, created and last seen.
- \`settings.json\`: the site's settings and those of email, payments and user accounts, and the wording admins gave
  SHADE's emails (\`emailTemplates\`).
- \`plugins/<plugin>/\`: each plugin's data, in its own shape or as its settings and its tables.

NDJSON is JSON with one value a line. Every time is in UTC.

## What is not in it

Passwords and their hashes, sessions, passkeys, two-factor secrets, API and program tokens, preview tokens, webhook
signing secrets, every setting marked secret, the server's keys and environment, the audit log, the error log and the
history of entries. The encrypted backup holds what an instance needs to come back.

Docs: https://docs.shadehq.dev/guide/users-and-security/exporting
`
}

const megabytes = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`
