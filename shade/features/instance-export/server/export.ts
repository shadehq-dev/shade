import { createHash, randomBytes } from 'node:crypto'
import { systemContext, withDb, type ServiceContext } from '../../../kernel/context.ts'
import type { Database, DbOrTx } from '../../../kernel/db/index.ts'
import { conflict, forbidden, parseInput, ShadeError, validation } from '../../../kernel/errors.ts'
import { log } from '../../../kernel/log.ts'
import { assertCan, assertInPerson } from '../../../kernel/permissions.ts'
import { hitRateLimit } from '../../../kernel/protection/protection.ts'
import { SHADE_VERSION } from '../../../kernel/version.ts'
import { recordAudit } from '../../audit/server/index.ts'
import { isEmailConfigured, languageGroups, sendEmail } from '../../email/server/index.ts'
import { exportedPlugins, type ExportedPlugin } from '../../plugin-manager/server/index.ts'
import { readSiteSettings } from '../../settings/server/index.ts'
import { activeAdmins, confirmIdentity, currentSessionId, passkeyConfirmationOptions, secondFactorsOf, type TeamAuth } from '../../team/server/index.ts'
import { ConfirmInstanceExportInput, INSTANCE_EXPORT_FORMAT, InstanceExportInput, type InstanceExportFactors, type InstanceExportFile, type InstanceExportManifest } from '../shared/instance-export.ts'
import { jsonText, writeExport, type ExportSink } from './layout.ts'
import { exportSize, measure, streamExport, type ExportPlan } from './stream.ts'

/*
 * Exporting an instance (decision 0044, points 1 to 6). An admin (`instance.export`, the admin role only, never a
 * custom role's, a token's, a plugin's or MCP's) signs in again with the password and a second factor, which gives a
 * ticket for five minutes, for that session, used once. The export reads the instance in one snapshot (a read-only
 * transaction in `repeatable read`): once to measure every file, then again as the `.tar` the browser saves, each file
 * checked against the first pass. Before the first byte it is audited (who, size, IP as a keyed hash, which parts) and
 * emailed to every admin. One at a time per instance (a lease), five a day (a counter); one that stops part way counts.
 * The file is not encrypted and holds personal data: the screen and the email say so.
 */

/** How long a confirmation stays good. */
export const INSTANCE_EXPORT_TICKET_TTL_MS = 5 * 60_000
/** Exports per instance in 24 hours. */
export const INSTANCE_EXPORTS_PER_DAY = 5
/** Tries at signing in again, per admin in 15 minutes. */
export const INSTANCE_EXPORT_ATTEMPTS = { limit: 5, windowMs: 15 * 60_000 } as const
/** The lease one export holds while it reads and streams; renewed while it goes on. */
const EXPORT_LEASE = 'instance.export'
const EXPORT_LEASE_TTL_MS = 60_000

export const NEEDS_SECOND_FACTOR_FOR_INSTANCE_EXPORT = { key: 'instanceExport.errors.needsSecondFactor' }

/** Who asks, as the team's Better Auth knows the request. */
export interface InstanceExportIdentity {
  auth: TeamAuth
  headers: Headers
}

/** What a ticket is bound to. */
interface Ticket {
  memberId: string
  sessionId: string
}

const ticketKey = (ticket: string) => `instance:export-ticket:${createHash('sha256').update(ticket).digest('hex')}`

/** The admin's own second factors, for the dialog. Permission: `instance.export`. */
export async function instanceExportFactors(ctx: ServiceContext): Promise<InstanceExportFactors> {
  assertCan(ctx.actor, 'instance.export')
  assertInPerson(ctx.actor)
  return { ...await secondFactorsOf(ctx.db, ctx.actor.id), email: await isEmailConfigured(ctx.db) }
}

/** An export is refused until email is set up, so every admin is always told (decision 0044 point 5). */
async function assertEmailSetUp(ctx: ServiceContext): Promise<void> {
  if (!await isEmailConfigured(ctx.db)) throw conflict({ key: 'instanceExport.errors.emailNotSetUp' }, 'Set up email first: every admin is emailed when the instance is exported')
}

/** A passkey challenge for signing in again, with its cookie. Permission: `instance.export`. */
export async function instanceExportPasskeyOptions(ctx: ServiceContext, identity: InstanceExportIdentity): Promise<{ value: unknown, headers: Headers }> {
  assertCan(ctx.actor, 'instance.export')
  assertInPerson(ctx.actor)
  return passkeyConfirmationOptions(ctx, identity.auth, identity.headers)
}

/**
 * Signing in again before an export: the password and a two-factor code or a passkey (decision 0044 point 5).
 * - Permission: `instance.export`, in person (never a token). CONFLICT until email is set up; FORBIDDEN without a
 *   second factor set up; RATE_LIMITED after 5 tries in 15 minutes; VALIDATION for a wrong password or factor.
 * - Returns a ticket for five minutes, bound to this admin and this session, used once.
 */
export async function confirmInstanceExport(ctx: ServiceContext, identity: InstanceExportIdentity, input: ConfirmInstanceExportInput): Promise<{ ticket: string, expiresAt: string }> {
  assertCan(ctx.actor, 'instance.export')
  assertInPerson(ctx.actor)
  await assertEmailSetUp(ctx)
  const { password, code, passkey } = parseInput(ConfirmInstanceExportInput, input)
  if (!ctx.cache) throw new Error('confirmInstanceExport needs the cache port on the context')
  const memberId = ctx.actor.id
  const factors = await secondFactorsOf(ctx.db, memberId)
  if (!factors.twoFactor && !factors.passkey) throw forbidden(NEEDS_SECOND_FACTOR_FOR_INSTANCE_EXPORT, 'Set up two-factor or a passkey on your account page before you export the instance')
  const attempt = await hitRateLimit(ctx.counters, `instance.export-confirm:${memberId}`, INSTANCE_EXPORT_ATTEMPTS.limit, INSTANCE_EXPORT_ATTEMPTS.windowMs)
  if (!attempt.allowed) throw new ShadeError('RATE_LIMITED', 'Too many attempts to sign in again. Try again in a quarter of an hour.')
  const confirmed = await confirmIdentity(ctx, identity.auth, identity.headers, { password, ...(code !== undefined ? { code } : {}), ...(passkey !== undefined ? { passkey } : {}) })
  if (!confirmed) {
    throw validation({ key: 'common.errors.signInAgain' }, 'Sign in again: the password or the second factor is not right', [{ path: 'password', message: 'The password or the second factor is not right', key: 'common.errors.passwordOrFactor' }])
  }
  const ticket = randomBytes(32).toString('base64url')
  await ctx.cache.set(ticketKey(ticket), { memberId, sessionId: confirmed.sessionId } satisfies Ticket, INSTANCE_EXPORT_TICKET_TTL_MS)
  return { ticket, expiresAt: new Date(Date.now() + INSTANCE_EXPORT_TICKET_TTL_MS).toISOString() }
}

/** What the API streams to the browser. */
export interface InstanceExport {
  filename: string
  /** The exact size of the `.tar`. */
  bytes: number
  body: AsyncIterable<Uint8Array>
}

/** What the audit entry and the email say the export holds (decision 0044 point 6). */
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
 * Starts an export (decision 0044 points 1 to 6).
 * - Permission: `instance.export`, in person; CONFLICT until email is set up; FORBIDDEN unless `ticket` was given to this admin, in this session, less
 *   than five minutes ago (it is used up either way); CONFLICT while another export runs; RATE_LIMITED past five in
 *   24 hours.
 * - Measures every file in one snapshot, then audits (`instance.export`: its size, its parts and the IP as a keyed
 *   hash) and emails every admin before the first byte.
 * - The body is the `.tar`, streamed from the same snapshot; a file that differs from what was measured ends it with an
 *   error. The snapshot and the lease are given back when the body ends, fails or is dropped.
 */
export async function startInstanceExport(ctx: ServiceContext, identity: InstanceExportIdentity, input: InstanceExportInput, request: { ip: string | null }): Promise<InstanceExport> {
  assertCan(ctx.actor, 'instance.export')
  assertInPerson(ctx.actor)
  await assertEmailSetUp(ctx)
  const { ticket } = parseInput(InstanceExportInput, input)
  if (!ctx.cache || !ctx.leases) throw new Error('startInstanceExport needs the cache and leases ports on the context')
  const sessionId = await currentSessionId(ctx, identity.auth, identity.headers)
  const bound = await ctx.cache.take<Ticket>(ticketKey(ticket))
  if (!bound || bound.memberId !== ctx.actor.id || bound.sessionId !== sessionId) {
    throw forbidden({ key: 'instanceExport.errors.confirmationLapsed' }, 'Sign in again to export: that confirmation was used, has expired, or is for another session')
  }

  const stop = new AbortController()
  const lease = await ctx.leases.hold(EXPORT_LEASE, EXPORT_LEASE_TTL_MS, `export-${randomBytes(6).toString('hex')}`, stop.signal)
  if (!lease) throw conflict({ key: 'instanceExport.errors.running' }, 'Another export of this instance is running. Try again when it is done.')
  let snapshot: Snapshot | null = null
  try {
    const day = await hitRateLimit(ctx.counters, 'instance.export', INSTANCE_EXPORTS_PER_DAY, 24 * 60 * 60_000)
    if (!day.allowed) throw new ShadeError('RATE_LIMITED', `An instance can be exported at most ${INSTANCE_EXPORTS_PER_DAY} times a day. Try again tomorrow.`, undefined, { key: 'instanceExport.errors.perDay', params: { count: INSTANCE_EXPORTS_PER_DAY } })
    snapshot = await openSnapshot(ctx.db)
    const inSnapshot = withDb(ctx, snapshot.tx)
    const plugins = await exportedPlugins(inSnapshot.db)
    const write = (sink: ExportSink) => writeExport(inSnapshot, sink, plugins)
    const plan = await measure(write)

    const createdAt = new Date().toISOString()
    const site = await readSiteSettings(inSnapshot.db)
    const address = ctx.adminUrl ?? ctx.apiUrl ?? null
    const manifestOf = (files: InstanceExportFile[]): Uint8Array => new TextEncoder().encode(`${jsonText({
      format: INSTANCE_EXPORT_FORMAT,
      shadeVersion: SHADE_VERSION,
      address,
      siteUrl: site.siteUrl,
      languages: { default: site.languages.default, others: site.languages.others.map(other => other.code) },
      createdAt,
      plugins: plugins.map(({ plugin, untrusted, enabled }) => ({ name: plugin.name, version: plugin.version, trusted: !untrusted, enabled })),
      missingMedia: [...plan.missing].map(path => path.split('/')[2]!),
      files
    } satisfies InstanceExportManifest, 2)}\n`)
    // A hash is always 64 characters: the manifest's size is known before the media are hashed.
    const manifestBytes = manifestOf(plan.files.map(file => ({ path: file.path, bytes: file.bytes, rows: file.rows, sha256: '0'.repeat(64) }))).length
    const readme = new TextEncoder().encode(exportReadme(address, site.siteName, createdAt))
    const bytes = exportSize(readme, plan, manifestBytes)
    const parts = partsOf(plan, plugins)

    const ipHash = request.ip && ctx.vault ? ctx.vault.hash(request.ip) : null
    await recordAudit(ctx.db, ctx, {
      action: 'instance.export',
      targetType: 'instance',
      summary: `Exported the instance (${parts.files} files)`,
      meta: { bytes, parts, ipHash }
    })
    await emailAdmins(ctx, parts, bytes)

    const opened = snapshot
    const today = createdAt.slice(0, 10)
    return {
      filename: `${hostOf(address)}-export-${today}.tar`,
      bytes,
      body: guarded(streamExport(write, plan, readme, manifestOf, manifestBytes), () => {
        opened.close()
        stop.abort()
      })
    }
  } catch (error) {
    snapshot?.close()
    stop.abort()
    throw error
  }
}

/** The host of the instance's address, for the file's name; `shade` without one. */
function hostOf(address: string | null): string {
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
- \`settings.json\`: the site's settings and those of email, payments and user accounts.
- \`plugins/<plugin>/\`: each plugin's data, in its own shape or as its settings and its tables.

NDJSON is JSON with one value a line. Every time is in UTC.

## What is not in it

Passwords and their hashes, sessions, passkeys, two-factor secrets, API and service tokens, preview tokens, webhook
signing secrets, every setting marked secret, the server's keys and environment, the audit log, the error log and the
history of entries. The encrypted backup holds what an instance needs to come back.

Docs: https://docs.shadehq.dev/guide/users-and-security/exporting
`
}

/** A read-only transaction in `repeatable read`, held open until `close`: every read in it sees the same instance. */
interface Snapshot {
  tx: DbOrTx
  close: () => void
}

function openSnapshot(db: Database): Promise<Snapshot> {
  return new Promise((resolve, reject) => {
    let opened = false
    db.transaction(tx => new Promise<void>((close) => {
      opened = true
      resolve({ tx, close: () => close() })
    }), { isolationLevel: 'repeatable read', accessMode: 'read only' }).catch((error: unknown) => {
      if (opened) log.error('the snapshot of an instance export ended with an error', { error })
      else reject(error instanceof Error ? error : new Error(String(error)))
    })
  })
}

/** Calls `done` when the stream ends, fails or is dropped by the browser. */
async function* guarded(body: AsyncIterable<Uint8Array>, done: () => void): AsyncIterable<Uint8Array> {
  try {
    yield* body
  } finally {
    done()
  }
}

const megabytes = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`

const WORDS = {
  en: {
    subject: (site: string) => `${site}: the instance was exported`,
    body: (who: string, parts: InstanceExportParts, size: string) => [
      `${who} exported this instance from the admin: ${size}, with ${parts.entries} entries, ${parts.media} media items, ${parts.submissions} form submissions, ${parts.teamMembers} team members and ${parts.users} users.`,
      '',
      'The file is not encrypted and holds personal data. If nobody expected this export, look at the audit log and change that admin\'s password.'
    ]
  },
  nl: {
    subject: (site: string) => `${site}: de omgeving is geëxporteerd`,
    body: (who: string, parts: InstanceExportParts, size: string) => [
      `${who} heeft deze omgeving geëxporteerd uit de admin: ${size}, met ${parts.entries} items, ${parts.media} media, ${parts.submissions} formulierinzendingen, ${parts.teamMembers} teamleden en ${parts.users} gebruikers.`,
      '',
      'Het bestand is niet versleuteld en bevat persoonsgegevens. Verwachtte niemand deze export, kijk dan in de auditlog en wijzig het wachtwoord van die beheerder.'
    ]
  }
} as const

/** Tells every active admin, in their own admin language (decision 0044 point 6). Never throws. */
async function emailAdmins(ctx: ServiceContext, parts: InstanceExportParts, bytes: number): Promise<void> {
  try {
    if (!await isEmailConfigured(ctx.db)) return
    const admins = (await activeAdmins(ctx.db)).map(admin => admin.email)
    const { siteName } = await readSiteSettings(ctx.db)
    for (const { language, to } of await languageGroups(ctx.db, admins)) {
      const words = language === 'nl' ? WORDS.nl : WORDS.en
      await sendEmail(systemContext(ctx, 'instance-export', ctx.via), { to, subject: words.subject(siteName || 'SHADE'), text: words.body(ctx.actor?.name ?? 'An admin', parts, megabytes(bytes)).join('\n') }, { source: 'instance-export' })
    }
  } catch (error) {
    log.error('could not tell the admins about an instance export', { error })
  }
}
