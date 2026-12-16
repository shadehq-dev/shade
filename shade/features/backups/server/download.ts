import { createHash } from 'node:crypto'
import * as z from 'zod'
import type { ServiceContext } from '../../../kernel/context.ts'
import { notFound } from '../../../kernel/errors.ts'
import { assertCan } from '../../../kernel/permissions.ts'
import { tarSize, writeTar, type TarEntry } from '../../../kernel/tar.ts'
import { composeEmail } from '../../../modules/email/email/server/index.ts'
import type { DataProducer } from '../../../modules/team/team/server/index.ts'
import type { BackupManifest, DownloadableBackup } from '../shared/backups.ts'
import { listBackups, readManifest, type RestoreSource } from './restore.ts'

/*
 * Downloading a backup from the admin (decision 0007 point 10): the producer `backup` of the one way a copy of the
 * instance's data leaves it (the team's `take-data.ts`: signing in again, the ticket, the limits, the audit entry and the
 * email). The download is one `.tar` streamed from the bucket: a README on restoring it, the manifest and every part
 * exactly as stored (still encrypted), each part's size and hash checked against the manifest on the way; a part that
 * does not match ends the stream with an error, so nothing incomplete looks finished. The key is never in it, nor in any
 * answer.
 */

/** The `.tar`'s README: what it is and how to restore it, with no secret in it. */
export function downloadReadme(manifest: BackupManifest, file = `${manifest.id}.tar`): string {
  return `# A backup of a SHADE instance

This file holds one backup, \`${manifest.id}\`, taken on ${manifest.createdAt} by SHADE ${manifest.shadeVersion} (Postgres ${manifest.postgresVersion}).
Its parts are exactly as SHADE stored them, encrypted: ${manifest.parts.map(part => `\`${part.object}\``).join(', ')} and \`manifest.json.enc\`.
Nothing in them can be read without the backup key.

## What you need besides this file

- **The backup key**, \`SHADE_BACKUP_KEY\`. It is not in this file and never in the admin. Ask whoever runs the server.
- **\`APP_SECRET\`** of the instance, for the secrets SHADE stores (provider keys and the like). It is not in the backup either.

## How to restore it

1. Run SHADE's image of version ${manifest.shadeVersion} or newer, with an empty Postgres database (version ${manifest.postgresVersion.split('.')[0]} or newer) set up with SHADE's three roles, as the deployment template's database makes them on its first start.
2. Copy this file to the server, and give the API's container \`DATABASE_URL\`, \`DATABASE_OWNER_URL\`, \`APP_SECRET\` and \`SHADE_BACKUP_KEY\`. No bucket is needed.
3. With the instance closed (\`SHADE_MAINTENANCE=true\`, the worker stopped), run in its container:

       node console/restore.mjs check --from ${file}
       node console/restore.mjs restore --from ${file}

4. Start the instance without \`SHADE_MAINTENANCE\`. It starts in maintenance mode: sign in as an admin, check, and switch it off.

Docs: https://docs.shadehq.dev/run/updating-and-backups
`
}

/** The good backups still in the bucket, newest first, with the size of their download. Permission: `backups.download`. */
export async function listDownloadableBackups(ctx: ServiceContext, maybe: RestoreSource | null): Promise<DownloadableBackup[]> {
  assertCan(ctx.actor, 'backups.download')
  const listed = await listBackups(bucket(maybe))
  return listed.flatMap(({ manifest }) => manifest
    ? [{ id: manifest.id, createdAt: manifest.createdAt, reason: manifest.reason, bytes: downloadSize(manifest, 0) }]
    : [])
}

/** The download's size: the README, the manifest (`manifestBytes`, 0 when not read yet: an estimate) and every part. */
function downloadSize(manifest: BackupManifest, manifestBytes: number): number {
  return tarSize([new TextEncoder().encode(downloadReadme(manifest)).length, manifestBytes, ...manifest.parts.map(part => part.bytes)])
}

/** What to take: one backup, by its id. */
const BackupOptions = z.strictObject({ id: z.string().min(1).max(200) })

/** The bucket, after the permission check: NOT_FOUND where built-in backups are not set up. */
function bucket(source: RestoreSource | null): RestoreSource {
  if (!source) throw notFound({ key: 'backups.errors.notSetUp' }, 'Built-in backups are not set up on this instance')
  return source
}

/** The manifest of a good backup in the bucket; NOT_FOUND otherwise. */
async function manifestOf(source: RestoreSource, id: string): Promise<BackupManifest> {
  try {
    return await readManifest(source, id)
  } catch {
    throw notFound({ key: 'backups.errors.noBackup', params: { id } }, `There is no backup ${id} in the bucket that opens`)
  }
}

/**
 * The backup as a copy an admin takes (decision 0007 point 10; the way out is the team's `take-data.ts`): action
 * `backups.download`, options `{ id }`. NOT_FOUND where backups are not set up, or for a backup that is not a good one
 * in the bucket. The file is the `.tar`, streamed from the bucket, its size known from the manifest before the first byte.
 */
export function backupDataProducer(maybe: RestoreSource | null): DataProducer<z.infer<typeof BackupOptions>> {
  return {
    kind: 'backup',
    action: 'backups.download',
    source: 'backups',
    options: BackupOptions,
    assertAvailable: () => {
      bucket(maybe)
    },
    check: async (_ctx, { id }) => {
      await manifestOf(bucket(maybe), id)
    },
    prepare: async (_ctx, { id }) => {
      const source = bucket(maybe)
      const manifest = await manifestOf(source, id)
      const stored = await source.target.get(`${id}/manifest.json.enc`)
      if (!stored) throw notFound({ key: 'backups.errors.noBackup', params: { id } }, `There is no backup ${id} in the bucket that opens`)
      return {
        filename: `${id}.tar`,
        contentType: 'application/x-tar',
        bytes: downloadSize(manifest, stored.length),
        body: streamBackup(source, manifest, stored),
        audit: { targetType: 'backup', targetId: id, summary: `Downloaded backup ${id}` },
        email: (db, language, about) => composeEmail({ db }, 'alerts.backup-downloaded', language, { ...about, backup: manifest.id, takenAt: manifest.createdAt })
      }
    }
  }
}

/** The tar's entries: the README, the manifest as stored, then each part, checked while it streams. */
function streamBackup(source: RestoreSource, manifest: BackupManifest, stored: Uint8Array): AsyncIterable<Uint8Array> {
  const readme = new TextEncoder().encode(downloadReadme(manifest))
  async function* entries(): AsyncIterable<TarEntry> {
    yield { name: 'README.md', size: readme.length, body: readme }
    yield { name: `${manifest.id}/manifest.json.enc`, size: stored.length, body: stored }
    for (const part of manifest.parts) {
      const stream = await source.target.getStream(`${manifest.id}/${part.object}`)
      if (!stream) throw new Error(`${part.object} is not in the bucket`)
      yield { name: `${manifest.id}/${part.object}`, size: part.bytes, body: checked(stream, part) }
    }
  }
  return writeTar(entries())
}

/** A part's bytes, hashed and counted on the way: an error at its end when they do not match the manifest. */
async function* checked(stream: AsyncIterable<Uint8Array>, part: BackupManifest['parts'][number]): AsyncIterable<Uint8Array> {
  const hash = createHash('sha256')
  let bytes = 0
  for await (const chunk of stream) {
    hash.update(chunk)
    bytes += chunk.length
    if (bytes > part.bytes) throw new Error(`${part.object} does not match its manifest: it was changed or damaged in the bucket`)
    yield chunk
  }
  if (bytes !== part.bytes || hash.digest('hex') !== part.sha256) throw new Error(`${part.object} does not match its manifest: it was changed or damaged in the bucket`)
}
