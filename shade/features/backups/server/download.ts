import { createHash, randomBytes } from 'node:crypto'
import type { ServiceContext } from '../../../kernel/context.ts'
import { systemContext } from '../../../kernel/context.ts'
import { conflict, forbidden, notFound, parseInput, ShadeError, validation } from '../../../kernel/errors.ts'
import { log } from '../../../kernel/log.ts'
import { assertCan, assertSignedIn } from '../../../kernel/permissions.ts'
import { hitRateLimit } from '../../../kernel/protection/protection.ts'
import { tarSize, writeTar, type TarEntry } from '../../../kernel/tar.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { isEmailConfigured, languageGroups, sendEmail } from '../../email/server/index.ts'
import { readSiteSettings } from '../../settings/server/index.ts'
import { activeAdmins, confirmIdentity, currentSessionId, passkeyConfirmationOptions, secondFactorsOf, type TeamAuth } from '../../team/server/index.ts'
import { BackupDownloadInput, ConfirmBackupDownloadInput, type BackupDownloadFactors, type BackupManifest, type DownloadableBackup } from '../shared/backups.ts'
import { listBackups, readManifest, type RestoreSource } from './restore.ts'

/*
 * Downloading a backup from the admin (decision 0040). An admin (`backups.download`, the admin role only) signs in again
 * with the password and a second factor, which gives a ticket for five minutes, for that one backup and that session,
 * used once. The download is one `.tar` streamed from the bucket: a README on restoring it, the manifest and every part
 * exactly as stored (still encrypted), each part's size and hash checked against the manifest on the way; a part that
 * does not match ends the stream with an error, so nothing incomplete looks finished. The key is never in it, nor in any
 * answer. Every download is audited (with the IP as a keyed hash) and emailed to every admin. One at a time per
 * instance (a lease), five a day (a counter); one that stops part way counts.
 */

/** How long a confirmation stays good. */
export const BACKUP_DOWNLOAD_TICKET_TTL_MS = 5 * 60_000
/** Downloads per instance in 24 hours. */
export const BACKUP_DOWNLOADS_PER_DAY = 5
/** Tries at signing in again, per admin in 15 minutes. */
export const BACKUP_DOWNLOAD_ATTEMPTS = { limit: 5, windowMs: 15 * 60_000 } as const
/** The lease one download holds while it streams; renewed while it goes on, so a broken stream frees it within this. */
const DOWNLOAD_LEASE = 'backups.download'
const DOWNLOAD_LEASE_TTL_MS = 60_000

export const NEEDS_SECOND_FACTOR_FOR_DOWNLOAD = { key: 'backups.errors.needsSecondFactor' }

/** Who asks, as the team's Better Auth knows the request. */
export interface DownloadIdentity {
  auth: TeamAuth
  headers: Headers
}

/** What a ticket is bound to. */
interface Ticket {
  memberId: string
  sessionId: string
  backupId: string
}

const ticketKey = (ticket: string) => `backups:download-ticket:${createHash('sha256').update(ticket).digest('hex')}`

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

1. Run SHADE's image of version ${manifest.shadeVersion} or newer, with an empty Postgres database (version ${manifest.postgresVersion.split('.')[0]} or newer).
2. Copy this file to the server, and give the API's container \`DATABASE_URL\`, \`APP_SECRET\` and \`SHADE_BACKUP_KEY\`. No bucket is needed.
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

/** The admin's own second factors and whether email is set up, for the dialog. Permission: `backups.download`. */
export async function backupDownloadFactors(ctx: ServiceContext): Promise<BackupDownloadFactors> {
  assertCan(ctx.actor, 'backups.download')
  assertSignedIn(ctx.actor)
  return { ...await secondFactorsOf(ctx.db, ctx.actor.id), email: await isEmailConfigured(ctx.db) }
}

/** A download is refused until email is set up, so every admin is always told (decision 0040 point 5). */
async function assertEmailSetUp(ctx: ServiceContext): Promise<void> {
  if (!await isEmailConfigured(ctx.db)) throw conflict({ key: 'backups.errors.emailNotSetUp' }, 'Set up email first: every admin is emailed when a backup is downloaded')
}

/** A passkey challenge for signing in again, with its cookie. Permission: `backups.download`. */
export async function backupDownloadPasskeyOptions(ctx: ServiceContext, identity: DownloadIdentity): Promise<{ value: unknown, headers: Headers }> {
  assertCan(ctx.actor, 'backups.download')
  assertSignedIn(ctx.actor)
  return passkeyConfirmationOptions(ctx, identity.auth, identity.headers)
}

/**
 * Signing in again before a download: the password and a two-factor code or a passkey (decision 0040 point 2).
 * - Permission: `backups.download`. CONFLICT until email is set up; FORBIDDEN without a second factor set up; NOT_FOUND for a backup that is not a
 *   good one in the bucket; RATE_LIMITED after 5 tries in 15 minutes; VALIDATION for a wrong password or factor.
 * - Returns a ticket for five minutes, bound to this admin, this session and this backup, used once.
 */
export async function confirmBackupDownload(ctx: ServiceContext, identity: DownloadIdentity, maybe: RestoreSource | null, id: string, input: ConfirmBackupDownloadInput): Promise<{ ticket: string, expiresAt: string }> {
  assertCan(ctx.actor, 'backups.download')
  assertSignedIn(ctx.actor)
  await assertEmailSetUp(ctx)
  const source = bucket(maybe)
  const { password, code, passkey } = parseInput(ConfirmBackupDownloadInput, input)
  if (!ctx.cache) throw new Error('confirmBackupDownload needs the cache port on the context')
  const memberId = ctx.actor.id
  const factors = await secondFactorsOf(ctx.db, memberId)
  if (!factors.twoFactor && !factors.passkey) throw forbidden(NEEDS_SECOND_FACTOR_FOR_DOWNLOAD, 'Set up two-factor or a passkey on your account page before you download a backup')
  await manifestOf(source, id)
  const attempt = await hitRateLimit(ctx.counters, `backups.download-confirm:${memberId}`, BACKUP_DOWNLOAD_ATTEMPTS.limit, BACKUP_DOWNLOAD_ATTEMPTS.windowMs)
  if (!attempt.allowed) throw new ShadeError('RATE_LIMITED', 'Too many attempts to sign in again. Try again in a quarter of an hour.')
  const confirmed = await confirmIdentity(ctx, identity.auth, identity.headers, { password, ...(code !== undefined ? { code } : {}), ...(passkey !== undefined ? { passkey } : {}) })
  if (!confirmed) {
    throw validation({ key: 'common.errors.signInAgain' }, 'Sign in again: the password or the second factor is not right', [{ path: 'password', message: 'The password or the second factor is not right', key: 'common.errors.passwordOrFactor' }])
  }
  const ticket = randomBytes(32).toString('base64url')
  await ctx.cache.set(ticketKey(ticket), { memberId, sessionId: confirmed.sessionId, backupId: id } satisfies Ticket, BACKUP_DOWNLOAD_TICKET_TTL_MS)
  return { ticket, expiresAt: new Date(Date.now() + BACKUP_DOWNLOAD_TICKET_TTL_MS).toISOString() }
}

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

/** What the API streams to the browser. */
export interface BackupDownload {
  filename: string
  /** The exact size of the `.tar`. */
  bytes: number
  body: AsyncIterable<Uint8Array>
}

/**
 * Starts a download (decision 0040 points 3 to 6).
 * - Permission: `backups.download`; CONFLICT until email is set up; FORBIDDEN unless `ticket` was given to this admin, in this session, for this
 *   backup, less than five minutes ago (it is used up either way); CONFLICT while another download runs; RATE_LIMITED
 *   past five in 24 hours.
 * - Audited (`backups.download`: the backup, its size and the IP as a keyed hash) and emailed to every admin before
 *   the first byte.
 * - The body streams the README, the manifest and every part from the bucket, each part's size and hash checked; a
 *   mismatch ends it with an error. The lease is given back when the body ends, fails or is dropped.
 */
export async function startBackupDownload(ctx: ServiceContext, identity: DownloadIdentity, maybe: RestoreSource | null, id: string, input: BackupDownloadInput, request: { ip: string | null }): Promise<BackupDownload> {
  assertCan(ctx.actor, 'backups.download')
  assertSignedIn(ctx.actor)
  await assertEmailSetUp(ctx)
  const source = bucket(maybe)
  const { ticket } = parseInput(BackupDownloadInput, input)
  if (!ctx.cache || !ctx.leases) throw new Error('startBackupDownload needs the cache and leases ports on the context')
  const sessionId = await currentSessionId(ctx, identity.auth, identity.headers)
  const bound = await ctx.cache.take<Ticket>(ticketKey(ticket))
  if (!bound || bound.memberId !== ctx.actor.id || bound.sessionId !== sessionId || bound.backupId !== id) {
    throw forbidden({ key: 'backups.errors.confirmationLapsed' }, 'Sign in again to download: that confirmation was used, has expired, or is for another session or backup')
  }
  const manifest = await manifestOf(source, id)
  const stored = await source.target.get(`${id}/manifest.json.enc`)
  if (!stored) throw notFound({ key: 'backups.errors.noBackup', params: { id } }, `There is no backup ${id} in the bucket that opens`)

  const stop = new AbortController()
  const lease = await ctx.leases.hold(DOWNLOAD_LEASE, DOWNLOAD_LEASE_TTL_MS, `download-${randomBytes(6).toString('hex')}`, stop.signal)
  if (!lease) throw conflict({ key: 'backups.errors.downloadRunning' }, 'Another backup is being downloaded. Try again when it is done.')
  try {
    const day = await hitRateLimit(ctx.counters, 'backups.download', BACKUP_DOWNLOADS_PER_DAY, 24 * 60 * 60_000)
    if (!day.allowed) throw new ShadeError('RATE_LIMITED', `At most ${BACKUP_DOWNLOADS_PER_DAY} backups can be downloaded a day. Try again tomorrow.`, undefined, { key: 'backups.errors.downloadsPerDay', params: { count: BACKUP_DOWNLOADS_PER_DAY } })
    const bytes = downloadSize(manifest, stored.length)
    const ipHash = request.ip && ctx.vault ? ctx.vault.hash(request.ip) : null
    await recordAudit(ctx.db, ctx, {
      action: 'backups.download',
      targetType: 'backup',
      targetId: id,
      summary: `Downloaded backup ${id}`,
      meta: { bytes, ipHash }
    })
    await emailAdmins(ctx, manifest)
    return { filename: `${id}.tar`, bytes, body: guarded(streamBackup(source, manifest, stored), stop) }
  } catch (error) {
    stop.abort()
    throw error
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

/** Gives the lease back when the stream ends, fails or is dropped by the browser. */
async function* guarded(body: AsyncIterable<Uint8Array>, stop: AbortController): AsyncIterable<Uint8Array> {
  try {
    yield* body
  } finally {
    stop.abort()
  }
}

const WORDS = {
  en: {
    subject: (site: string) => `${site}: a backup was downloaded`,
    body: (who: string, id: string, at: string) => [`${who} downloaded backup ${id} (taken ${at}) from the admin.`, '', 'The file is encrypted: it opens only with the backup key, which is not in the admin. If nobody expected this download, look at the audit log and change that admin\'s password.']
  },
  nl: {
    subject: (site: string) => `${site}: er is een back-up gedownload`,
    body: (who: string, id: string, at: string) => [`${who} heeft back-up ${id} (gemaakt ${at}) gedownload uit de admin.`, '', 'Het bestand is versleuteld: het opent alleen met de back-upsleutel, die niet in de admin staat. Verwachtte niemand deze download, kijk dan in de auditlog en wijzig het wachtwoord van die beheerder.']
  }
} as const

/** Tells every active admin, in their own admin language (decision 0040 point 5). Never throws. */
async function emailAdmins(ctx: ServiceContext, manifest: BackupManifest): Promise<void> {
  try {
    if (!await isEmailConfigured(ctx.db)) return
    const admins = (await activeAdmins(ctx.db)).map(admin => admin.email)
    const { siteName } = await readSiteSettings(ctx.db)
    for (const { language, to } of await languageGroups(ctx.db, admins)) {
      const words = language === 'nl' ? WORDS.nl : WORDS.en
      await sendEmail(systemContext(ctx, 'backups', ctx.via), { to, subject: words.subject(siteName || 'SHADE'), text: words.body(ctx.actor?.name ?? 'An admin', manifest.id, manifest.createdAt).join('\n') }, { source: 'backups' })
    }
  } catch (error) {
    log.error('could not tell the admins about a backup download', { error })
  }
}
