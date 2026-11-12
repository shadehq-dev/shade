import { createHash, randomBytes } from 'node:crypto'
import type { ServiceContext } from '../../../kernel/context.ts'
import { systemContext } from '../../../kernel/context.ts'
import type { Database, DbOrTx } from '../../../kernel/db/index.ts'
import { conflict, forbidden, notFound, parseInput, ShadeError, validation } from '../../../kernel/errors.ts'
import { log } from '../../../kernel/log.ts'
import { assertCan, assertInPerson } from '../../../kernel/permissions.ts'
import { hitRateLimit } from '../../../kernel/protection/protection.ts'
import { earliestAuditDay, recordAudit, writeAuditExport } from '../../audit/server/index.ts'
import { AuditExportInput, ConfirmAuditExportInput, type AuditExportFormat, type AuditExportFactors, type AuditExportQuery, type AuditExportResult } from '../../audit/shared/index.ts'
import { isEmailConfigured, languageGroups, sendEmail } from '../../email/server/index.ts'
import { readSiteSettings } from '../../settings/server/index.ts'
import type { TeamAuth } from './auth-loader.ts'
import { confirmIdentity, currentSessionId, passkeyConfirmationOptions, secondFactorsOf } from './confirm-identity.ts'
import { activeAdmins } from './directory.ts'

/*
 * Exporting the audit log (decision 0046). An admin (`audit.export`, the admin role only) signs in again with the
 * password and a second factor, which gives a ticket for five minutes, for that session and that one export: its format
 * and its filters, used once. The export reads the log in one snapshot (a read-only transaction in `repeatable read`)
 * twice: first to count the entries and hash the file, then to stream it. So the audit entry and the email to every
 * admin, written before the first byte, hold the file's SHA-256 and its count, and the browser can check the file it
 * got. One at a time per instance (a lease), ten a day (a counter); one that stops part way counts.
 */

/** How long a confirmation stays good. */
export const AUDIT_EXPORT_TICKET_TTL_MS = 5 * 60_000
/** Exports per instance in 24 hours. */
export const AUDIT_EXPORTS_PER_DAY = 10
/** Tries at signing in again, per admin in 15 minutes. */
export const AUDIT_EXPORT_ATTEMPTS = { limit: 5, windowMs: 15 * 60_000 } as const
/** The lease one export holds while it reads and streams; renewed while it goes on. */
const EXPORT_LEASE = 'audit.export'
const EXPORT_LEASE_TTL_MS = 60_000

export const NEEDS_SECOND_FACTOR_FOR_EXPORT = { key: 'audit.export.errors.needsSecondFactor' }

/** Who asks, as the team's Better Auth knows the request. */
export interface ExportIdentity {
  auth: TeamAuth
  headers: Headers
}

/** What a ticket is bound to. */
interface Ticket {
  memberId: string
  sessionId: string
  format: AuditExportFormat
  query: AuditExportQuery
}

const ticketKey = (ticket: string) => `audit:export-ticket:${createHash('sha256').update(ticket).digest('hex')}`

/** What an export started with a ticket holds, kept for the admin and session that started it. */
interface StoredResult extends AuditExportResult {
  memberId: string
  sessionId: string
}

const resultKey = (ticket: string) => `audit:export-result:${createHash('sha256').update(ticket).digest('hex')}`

/** The admin's own second factors, whether email is set up and the first day the log holds, for the dialog. Permission: `audit.export`. */
export async function auditExportFactors(ctx: ServiceContext): Promise<AuditExportFactors> {
  assertCan(ctx.actor, 'audit.export')
  assertInPerson(ctx.actor)
  return { ...await secondFactorsOf(ctx.db, ctx.actor.id), email: await isEmailConfigured(ctx.db), earliest: await earliestAuditDay(ctx.db) }
}

/** An export is refused until email is set up, so every admin is always told (decision 0046 point 6). */
async function assertEmailSetUp(ctx: ServiceContext): Promise<void> {
  if (!await isEmailConfigured(ctx.db)) throw conflict({ key: 'audit.export.errors.emailNotSetUp' }, 'Set up email first: every admin is emailed when the audit log is exported')
}

/** A passkey challenge for signing in again, with its cookie. Permission: `audit.export`. */
export async function auditExportPasskeyOptions(ctx: ServiceContext, identity: ExportIdentity): Promise<{ value: unknown, headers: Headers }> {
  assertCan(ctx.actor, 'audit.export')
  assertInPerson(ctx.actor)
  return passkeyConfirmationOptions(ctx, identity.auth, identity.headers)
}

/**
 * Signing in again before an export: the password and a two-factor code or a passkey (decision 0046 point 5).
 * - Permission: `audit.export`. CONFLICT until email is set up; FORBIDDEN without a second factor set up; VALIDATION for filters the export does not
 *   take (no days, more than 366 of them) and for a wrong password or factor; RATE_LIMITED after 5 tries in 15 minutes.
 * - Returns a ticket for five minutes, bound to this admin, this session, the format and the filters, used once.
 */
export async function confirmAuditExport(ctx: ServiceContext, identity: ExportIdentity, input: ConfirmAuditExportInput): Promise<{ ticket: string, expiresAt: string }> {
  assertCan(ctx.actor, 'audit.export')
  assertInPerson(ctx.actor)
  await assertEmailSetUp(ctx)
  const { password, code, passkey, format, query } = parseInput(ConfirmAuditExportInput, input)
  if (!ctx.cache) throw new Error('confirmAuditExport needs the cache port on the context')
  const memberId = ctx.actor.id
  const factors = await secondFactorsOf(ctx.db, memberId)
  if (!factors.twoFactor && !factors.passkey) throw forbidden(NEEDS_SECOND_FACTOR_FOR_EXPORT, 'Set up two-factor or a passkey on your account page before you export the audit log')
  const attempt = await hitRateLimit(ctx.counters, `audit.export-confirm:${memberId}`, AUDIT_EXPORT_ATTEMPTS.limit, AUDIT_EXPORT_ATTEMPTS.windowMs)
  if (!attempt.allowed) throw new ShadeError('RATE_LIMITED', 'Too many attempts to sign in again. Try again in a quarter of an hour.')
  const confirmed = await confirmIdentity(ctx, identity.auth, identity.headers, { password, ...(code !== undefined ? { code } : {}), ...(passkey !== undefined ? { passkey } : {}) })
  if (!confirmed) {
    throw validation({ key: 'common.errors.signInAgain' }, 'Sign in again: the password or the second factor is not right', [{ path: 'password', message: 'The password or the second factor is not right', key: 'common.errors.passwordOrFactor' }])
  }
  const ticket = randomBytes(32).toString('base64url')
  await ctx.cache.set(ticketKey(ticket), { memberId, sessionId: confirmed.sessionId, format, query } satisfies Ticket, AUDIT_EXPORT_TICKET_TTL_MS)
  return { ticket, expiresAt: new Date(Date.now() + AUDIT_EXPORT_TICKET_TTL_MS).toISOString() }
}

/** What the API streams to the browser. */
export interface AuditExport {
  filename: string
  contentType: string
  /** The file's exact size, its SHA-256 (hex) and how many entries it holds: the same as in the audit entry. */
  bytes: number
  sha256: string
  entries: number
  body: AsyncIterable<Uint8Array>
}

/**
 * Starts an export (decision 0046 points 2 to 8).
 * - Permission: `audit.export`; CONFLICT until email is set up; FORBIDDEN unless `ticket` was given to this admin, in this session, less than five
 *   minutes ago (it is used up either way); CONFLICT while another export runs; RATE_LIMITED past ten in 24 hours.
 * - Reads the entries in one snapshot: once for the count, size and SHA-256, which are audited (`audit.export`, with the
 *   format, the filters and the IP as a keyed hash) and emailed to every admin before the first byte; then again as the
 *   body, whose hash is checked at its end. The snapshot and the lease are given back when the body ends, fails or is
 *   dropped.
 */
export async function startAuditExport(ctx: ServiceContext, identity: ExportIdentity, input: AuditExportInput, request: { ip: string | null }): Promise<AuditExport> {
  assertCan(ctx.actor, 'audit.export')
  assertInPerson(ctx.actor)
  await assertEmailSetUp(ctx)
  const { ticket } = parseInput(AuditExportInput, input)
  if (!ctx.cache || !ctx.leases) throw new Error('startAuditExport needs the cache and leases ports on the context')
  const sessionId = await currentSessionId(ctx, identity.auth, identity.headers)
  const bound = await ctx.cache.take<Ticket>(ticketKey(ticket))
  if (!bound || bound.memberId !== ctx.actor.id || bound.sessionId !== sessionId) {
    throw forbidden({ key: 'audit.export.errors.confirmationLapsed' }, 'Sign in again to export: that confirmation was used, has expired, or is for another session')
  }
  const { format, query } = bound

  const stop = new AbortController()
  const lease = await ctx.leases.hold(EXPORT_LEASE, EXPORT_LEASE_TTL_MS, `export-${randomBytes(6).toString('hex')}`, stop.signal)
  if (!lease) throw conflict({ key: 'audit.export.errors.running' }, 'Another export of the audit log is running. Try again when it is done.')
  let snapshot: Snapshot | null = null
  try {
    const day = await hitRateLimit(ctx.counters, 'audit.export', AUDIT_EXPORTS_PER_DAY, 24 * 60 * 60_000)
    if (!day.allowed) throw new ShadeError('RATE_LIMITED', `The audit log can be exported at most ${AUDIT_EXPORTS_PER_DAY} times a day. Try again tomorrow.`, undefined, { key: 'audit.export.errors.perDay', params: { count: AUDIT_EXPORTS_PER_DAY } })
    snapshot = await openSnapshot(ctx.db)
    const tx = snapshot.tx
    const file = await measure(counted => writeAuditExport(tx, query, format, counted))
    const ipHash = request.ip && ctx.vault ? ctx.vault.hash(request.ip) : null
    await recordAudit(ctx.db, ctx, {
      action: 'audit.export',
      targetType: 'audit_log',
      summary: `Exported ${file.entries} audit ${file.entries === 1 ? 'entry' : 'entries'} as ${format === 'csv' ? 'CSV' : 'NDJSON'} (${query.from} to ${query.to})`,
      meta: { format, query, entries: file.entries, bytes: file.bytes, sha256: file.sha256, ipHash }
    })
    await emailAdmins(ctx, format, query, file)
    const filename = `audit-log-${query.from}-to-${query.to}.${format}`
    // The browser saves the file as it streams, so it cannot read the answer's headers: it asks for these instead.
    await ctx.cache.set(resultKey(ticket), { memberId: ctx.actor.id, sessionId, filename, ...file } satisfies StoredResult, AUDIT_EXPORT_TICKET_TTL_MS)
    const opened = snapshot
    const body = checked(writeAuditExport(opened.tx, query, format), file.sha256)
    return {
      filename,
      contentType: format === 'csv' ? 'text/csv; charset=utf-8' : 'application/x-ndjson; charset=utf-8',
      ...file,
      body: guarded(body, () => {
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

/**
 * What the export started with `ticket` holds: its file name, count, size and SHA-256, as audited and emailed, for the
 * dialog to show while the browser saves the file (decision 0046, As built point 3). Permission: `audit.export`, in
 * person; NOT_FOUND before the export started, five minutes after, and for another admin or session.
 */
export async function auditExportResult(ctx: ServiceContext, identity: ExportIdentity, input: AuditExportInput): Promise<AuditExportResult> {
  assertCan(ctx.actor, 'audit.export')
  assertInPerson(ctx.actor)
  const { ticket } = parseInput(AuditExportInput, input)
  if (!ctx.cache) throw new Error('auditExportResult needs the cache port on the context')
  const sessionId = await currentSessionId(ctx, identity.auth, identity.headers)
  const stored = await ctx.cache.get<StoredResult>(resultKey(ticket))
  if (!stored || stored.memberId !== ctx.actor.id || stored.sessionId !== sessionId) {
    throw notFound({ key: 'audit.export.errors.noResult' }, 'No export was started with that confirmation in this session')
  }
  const { filename, entries, bytes, sha256 } = stored
  return { filename, entries, bytes, sha256 }
}

/** A read-only transaction in `repeatable read`, held open until `close`: every read in it sees the same log. */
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
      if (opened) log.error('the snapshot of an audit log export ended with an error', { error })
      else reject(error instanceof Error ? error : new Error(String(error)))
    })
  })
}

/** The file read once: its size, SHA-256 and entries, without keeping it. */
async function measure(write: (counted: (entries: number) => void) => AsyncIterable<Uint8Array>): Promise<{ bytes: number, sha256: string, entries: number }> {
  const hash = createHash('sha256')
  let bytes = 0
  let entries = 0
  const counted = (count: number) => {
    entries += count
  }
  for await (const chunk of write(counted)) {
    hash.update(chunk)
    bytes += chunk.length
  }
  return { bytes, sha256: hash.digest('hex'), entries }
}

/** The body's bytes, hashed on the way: an error at its end when they are not the file that was audited. */
async function* checked(body: AsyncIterable<Uint8Array>, sha256: string): AsyncIterable<Uint8Array> {
  const hash = createHash('sha256')
  for await (const chunk of body) {
    hash.update(chunk)
    yield chunk
  }
  if (hash.digest('hex') !== sha256) throw new Error('The audit log export changed while it streamed')
}

/** Calls `done` when the stream ends, fails or is dropped by the browser. */
async function* guarded(body: AsyncIterable<Uint8Array>, done: () => void): AsyncIterable<Uint8Array> {
  try {
    yield* body
  } finally {
    done()
  }
}

const WORDS = {
  en: {
    subject: (site: string) => `${site}: the audit log was exported`,
    body: (who: string, format: string, query: AuditExportQuery, file: { entries: number, sha256: string }) => [
      `${who} exported the audit log from the admin as ${format}: ${file.entries} entries from ${query.from} to ${query.to}.`,
      `The file's SHA-256: ${file.sha256}`,
      '',
      'The file holds personal data: names and the addresses tried at failed sign-ins. If nobody expected this export, look at the audit log and change that admin\'s password.'
    ]
  },
  nl: {
    subject: (site: string) => `${site}: de auditlog is geëxporteerd`,
    body: (who: string, format: string, query: AuditExportQuery, file: { entries: number, sha256: string }) => [
      `${who} heeft de auditlog geëxporteerd uit de admin als ${format}: ${file.entries} regels van ${query.from} tot en met ${query.to}.`,
      `De SHA-256 van het bestand: ${file.sha256}`,
      '',
      'Het bestand bevat persoonsgegevens: namen en de adressen die bij mislukte aanmeldingen zijn geprobeerd. Verwachtte niemand deze export, kijk dan in de auditlog en wijzig het wachtwoord van die beheerder.'
    ]
  }
} as const

/** Tells every active admin, in their own admin language (decision 0046 point 6). Never throws. */
async function emailAdmins(ctx: ServiceContext, format: AuditExportFormat, query: AuditExportQuery, file: { entries: number, sha256: string }): Promise<void> {
  try {
    if (!await isEmailConfigured(ctx.db)) return
    const admins = (await activeAdmins(ctx.db)).map(admin => admin.email)
    const { siteName } = await readSiteSettings(ctx.db)
    for (const { language, to } of await languageGroups(ctx.db, admins)) {
      const words = language === 'nl' ? WORDS.nl : WORDS.en
      await sendEmail(systemContext(ctx, 'audit', ctx.via), { to, subject: words.subject(siteName || 'SHADE'), text: words.body(ctx.actor?.name ?? 'An admin', format === 'csv' ? 'CSV' : 'NDJSON', query, file).join('\n') }, { source: 'audit' })
    }
  } catch (error) {
    log.error('could not tell the admins about an audit log export', { error })
  }
}
