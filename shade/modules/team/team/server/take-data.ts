import { createHash, randomBytes } from 'node:crypto'
import { recordAuditAlone } from '../../../../kernel/events/index.ts'
import type * as z from 'zod'
import type { Action } from '../../../../kernel/actions.ts'
import { systemContext, type ServiceContext } from '../../../../kernel/context.ts'
import type { DbOrTx } from '../../../../kernel/db/index.ts'
import { conflict, forbidden, notFound, parseInput, ShadeError, validation } from '../../../../kernel/errors.ts'
import { log } from '../../../../kernel/log.ts'
import { assertCan, assertInPerson } from '../../../../kernel/permissions.ts'
import { hitRateLimit } from '../../../../kernel/protection/protection.ts'
import { oneTimeTickets, whenStreamEnds } from '../../../../kernel/tickets.ts'
import { isEmailConfigured, languageGroups, sendEmail } from '../../../../modules/email/email/server/index.ts'
import { readSiteSettings } from '../../../settings/settings/server/index.ts'
import { ConfirmTakeDataInput, TakeDataInput, type TakeDataFactors, type TakeDataResult } from '../shared/take-data.ts'
import type { TeamAuth } from './auth-loader.ts'
import { confirmIdentity, currentSessionId, passkeyConfirmationOptions, secondFactorsOf } from './confirm-identity.ts'
import { activeAdmins } from './directory.ts'
import { db } from './data.ts'

/*
 * The one way a copy of an instance's data leaves it (decision 0007 point 10). A producer (a `kind`: the backup in
 * `features/backups`, the instance export in `features/instance-export`, the audit log export in `audit-export.ts`
 * beside this file) says what the copy is; this shell does the rest, once for every kind. An admin, holding the
 * producer's action (admin-only, never a custom role's, a token's, a module's or MCP's), signs in again with the password
 * and a second factor, which gives a ticket for five minutes, bound to that admin, that session, the kind and what to
 * take, used once. The copy is refused until email is set up. Before the first byte it is audited (`data.taken`: the
 * kind, its size, the IP as a keyed hash and what the producer adds) and emailed to every admin in the producer's
 * wording. One of each kind at a time per instance (a lease), five a day unless the kind says otherwise (a counter);
 * one that stops part way counts. What the copy holds (its name, size and what the kind adds) is kept for the admin and
 * session that started it, for the dialog to show while the browser saves the file.
 */

/** How long a confirmation stays good. */
export const TAKE_DATA_TICKET_TTL_MS = 5 * 60_000
/** Copies of one kind per instance in 24 hours, unless the kind says otherwise. */
export const TAKE_DATA_PER_DAY = 5
/** Tries at signing in again, per admin in 15 minutes, for every kind together. */
const TAKE_DATA_ATTEMPTS = { limit: 5, windowMs: 15 * 60_000 } as const
/** The lease one copy holds while it is made and streams; renewed while it goes on, so a broken stream frees it within this. */
const LEASE_TTL_MS = 60_000

const NEEDS_SECOND_FACTOR_TO_TAKE_DATA = { key: 'team.takeData.errors.needsSecondFactor' }

/** Who asks, as the team's Better Auth knows the request. */
export interface TakeDataIdentity {
  auth: TeamAuth
  headers: Headers
}

/** What one producer's copy says in its audit entry and its email, and the copy itself, measured before the first byte. */
export interface PreparedData {
  filename: string
  contentType: string
  /** The exact size of the file. */
  bytes: number
  body: AsyncIterable<Uint8Array>
  /** The audit entry's target and summary, and what it adds to `kind`, `bytes` and `ipHash`. */
  audit: { targetType: string, targetId?: string, summary: string, meta?: Record<string, unknown> }
  /** The email to the admins, in one language, in the wording an admin may edit (decision 0013 point 23). */
  email(db: DbOrTx, language: string, about: { siteName: string, who: string }): Promise<{ subject: string, text: string }>
  /** What the dialog may show of the copy besides its name and size, as audited (the audit export's count and SHA-256). */
  result?: Record<string, unknown>
  /** Gives back what preparing holds (a snapshot), when the body ends, fails or is dropped, or the start fails. */
  close?(): void
}

/** One kind of copy. Its code stays its own: how the file is read and checked; only the way out is shared. */
export interface DataProducer<Options = unknown> {
  kind: string
  /** The action that allows it: admin-only (decision 0010). */
  action: Action
  /** The part it belongs to: the email's source and the error log's scope. */
  source: string
  /** What to take, as the confirmation gives it. */
  options: z.ZodType<Options>
  /** Copies of this kind per instance in 24 hours: `TAKE_DATA_PER_DAY` unless given. */
  perDay?: number
  /** What the dialog needs besides the factors (the audit log's first day). */
  details?(ctx: ServiceContext): Promise<Record<string, unknown>>
  /** Refuses (NOT_FOUND) where this kind cannot be taken on this instance: before anything else is read. */
  assertAvailable?(): void
  /** Refuses (NOT_FOUND) what is not there to take, when the admin signs in again. */
  check?(ctx: ServiceContext, options: Options): Promise<void>
  /** Reads and measures the copy: called with the lease held, after the limits. */
  prepare(ctx: ServiceContext, options: Options): Promise<PreparedData>
}

/** What the API streams to the browser. */
export interface TakenData {
  filename: string
  contentType: string
  bytes: number
  body: AsyncIterable<Uint8Array>
  /** What the kind adds to the name and size, as audited. */
  result: Record<string, unknown>
}

/** What a ticket is bound to. */
interface Ticket {
  memberId: string
  sessionId: string
  kind: string
  options: unknown
}

const tickets = oneTimeTickets<Ticket>('data:take-ticket', TAKE_DATA_TICKET_TTL_MS)

/** What a copy started with a ticket holds, kept for the admin and session that started it. */
interface StoredResult extends TakeDataResult {
  memberId: string
  sessionId: string
  kind: string
}

const resultKey = (ticket: string) => `data:take-result:${createHash('sha256').update(ticket).digest('hex')}`

/** The producer of `kind` among those the instance has; NOT_FOUND for any other. */
export function dataProducerOf(producers: readonly DataProducer[], kind: string): DataProducer {
  const producer = producers.find(candidate => candidate.kind === kind)
  if (!producer) throw notFound({ key: 'team.takeData.errors.noKind', params: { kind } }, `There is no copy of the instance's data called ${kind}`)
  return producer
}

function assertMayTake(ctx: ServiceContext, producer: DataProducer): asserts ctx is ServiceContext & { actor: NonNullable<ServiceContext['actor']> } {
  assertCan(ctx.actor, producer.action)
  assertInPerson(ctx.actor)
}

/** A copy is refused until email is set up, so every admin is always told (decision 0007 point 10.5). */
async function assertEmailSetUp(ctx: ServiceContext): Promise<void> {
  if (!await isEmailConfigured(ctx)) throw conflict({ key: 'team.takeData.errors.emailNotSetUp' }, 'Set up email first: every admin is emailed when a copy of the instance\'s data is taken')
}

/**
 * The admin's own second factors, whether email is set up, how many copies of the kind a day, and what else the kind's
 * dialog needs, for the dialog. Permission: the producer's action.
 */
export async function takeDataFactors(ctx: ServiceContext, producer: DataProducer): Promise<TakeDataFactors> {
  assertMayTake(ctx, producer)
  const details = await producer.details?.(ctx) ?? {}
  return { ...details, ...await secondFactorsOf(ctx, ctx.actor.id), email: await isEmailConfigured(ctx), perDay: perDayOf(producer) }
}

const perDayOf = (producer: DataProducer) => producer.perDay ?? TAKE_DATA_PER_DAY

/** A passkey challenge for signing in again, with its cookie. Permission: the producer's action. */
export async function takeDataPasskeyOptions(ctx: ServiceContext, producer: DataProducer, identity: TakeDataIdentity): Promise<{ value: unknown, headers: Headers }> {
  assertMayTake(ctx, producer)
  return passkeyConfirmationOptions(ctx, identity.auth, identity.headers)
}

/**
 * Signing in again before a copy: the password and a two-factor code or a passkey (decision 0007 point 10.2).
 * - Permission: the producer's action, in person. CONFLICT until email is set up; NOT_FOUND where the kind cannot be
 *   taken here or what to take is not there; VALIDATION for options the kind does not take; FORBIDDEN without a second
 *   factor set up; RATE_LIMITED after 5 tries in 15 minutes; VALIDATION for a wrong password or factor.
 * - Returns a ticket for five minutes, bound to this admin, this session, the kind and the options, used once.
 */
export async function confirmTakeData(ctx: ServiceContext, producer: DataProducer, identity: TakeDataIdentity, input: ConfirmTakeDataInput): Promise<{ ticket: string, expiresAt: string }> {
  assertMayTake(ctx, producer)
  await assertEmailSetUp(ctx)
  producer.assertAvailable?.()
  const { password, code, passkey, options: given } = parseInput(ConfirmTakeDataInput, input)
  const options = parseInput(producer.options, given)
  if (!ctx.cache) throw new Error('confirmTakeData needs the cache port on the context')
  const memberId = ctx.actor.id
  const factors = await secondFactorsOf(ctx, memberId)
  if (!factors.twoFactor && !factors.passkey) throw forbidden(NEEDS_SECOND_FACTOR_TO_TAKE_DATA, 'Set up two-factor or a passkey on your account page before you take a copy of the instance\'s data')
  await producer.check?.(ctx, options)
  const attempt = await hitRateLimit(ctx.counters, `data.take-confirm:${memberId}`, TAKE_DATA_ATTEMPTS.limit, TAKE_DATA_ATTEMPTS.windowMs)
  if (!attempt.allowed) throw new ShadeError('RATE_LIMITED', 'Too many attempts to sign in again. Try again in a quarter of an hour.')
  const confirmed = await confirmIdentity(ctx, identity.auth, identity.headers, { password, ...(code !== undefined ? { code } : {}), ...(passkey !== undefined ? { passkey } : {}) })
  if (!confirmed) {
    throw validation({ key: 'common.errors.signInAgain' }, 'Sign in again: the password or the second factor is not right', [{ path: 'password', message: 'The password or the second factor is not right', key: 'common.errors.passwordOrFactor' }])
  }
  return tickets.issue(ctx.cache, { memberId, sessionId: confirmed.sessionId, kind: producer.kind, options })
}

/**
 * Starts a copy (decision 0007 points 10.3 to 10.6).
 * - Permission: the producer's action, in person; CONFLICT until email is set up; NOT_FOUND where the kind cannot be
 *   taken here; FORBIDDEN unless `ticket` was given to this admin, in this session, for this kind, less than five minutes
 *   ago (it is used up either way); CONFLICT while another copy of the kind is made; RATE_LIMITED past the kind's
 *   limit in 24 hours.
 * - The producer measures the copy; then it is audited (`data.taken`) and emailed to every admin before the first byte,
 *   and what it holds is kept for `takeDataResult`, for as long as a ticket.
 * - The lease, and what the producer holds, are given back when the body ends, fails or is dropped.
 */
export async function startTakeData(ctx: ServiceContext, producer: DataProducer, identity: TakeDataIdentity, input: TakeDataInput, request: { ip: string | null }): Promise<TakenData> {
  assertMayTake(ctx, producer)
  await assertEmailSetUp(ctx)
  producer.assertAvailable?.()
  const { ticket } = parseInput(TakeDataInput, input)
  if (!ctx.cache || !ctx.leases) throw new Error('startTakeData needs the cache and leases ports on the context')
  const sessionId = await currentSessionId(ctx, identity.auth, identity.headers)
  const bound = await tickets.take(ctx.cache, ticket)
  if (!bound || bound.memberId !== ctx.actor.id || bound.sessionId !== sessionId || bound.kind !== producer.kind) {
    throw forbidden({ key: 'team.takeData.errors.confirmationLapsed' }, 'Sign in again: that confirmation was used, has expired, or is for another session or copy')
  }
  const options = parseInput(producer.options, bound.options)

  const stop = new AbortController()
  const lease = await ctx.leases.hold(`data.take:${producer.kind}`, LEASE_TTL_MS, `take-${randomBytes(6).toString('hex')}`, stop.signal)
  if (!lease) throw conflict({ key: 'team.takeData.errors.running' }, 'Another copy of this kind is being made. Try again when it is done.')
  let prepared: PreparedData | null = null
  try {
    const perDay = perDayOf(producer)
    const day = await hitRateLimit(ctx.counters, `data.take:${producer.kind}`, perDay, 24 * 60 * 60_000)
    if (!day.allowed) throw new ShadeError('RATE_LIMITED', `At most ${perDay} copies of this kind can be taken a day. Try again tomorrow.`, undefined, { key: 'team.takeData.errors.perDay', params: { count: perDay } })
    prepared = await producer.prepare(ctx, options)
    const ipHash = request.ip && ctx.vault ? ctx.vault.hash(request.ip) : null
    await recordAuditAlone(ctx, ctx, {
      action: 'data.taken',
      targetType: prepared.audit.targetType,
      ...(prepared.audit.targetId !== undefined ? { targetId: prepared.audit.targetId } : {}),
      summary: prepared.audit.summary,
      meta: { kind: producer.kind, bytes: prepared.bytes, ipHash, ...prepared.audit.meta }
    })
    await emailAdmins(ctx, producer, prepared)
    const opened = prepared
    const result = opened.result ?? {}
    // The browser saves the file as it streams, so it cannot read the answer's headers: the dialog asks for these instead.
    await ctx.cache.set(resultKey(ticket), { ...result, memberId: ctx.actor.id, sessionId, kind: producer.kind, filename: opened.filename, bytes: opened.bytes } satisfies StoredResult, TAKE_DATA_TICKET_TTL_MS)
    return {
      filename: opened.filename,
      contentType: opened.contentType,
      bytes: opened.bytes,
      result,
      body: whenStreamEnds(opened.body, () => {
        opened.close?.()
        stop.abort()
      })
    }
  } catch (error) {
    prepared?.close?.()
    stop.abort()
    throw error
  }
}

/**
 * What the copy started with `ticket` holds: its file name, size and what the kind adds, as audited and emailed, for the
 * dialog to show while the browser saves the file. Permission: the producer's action, in person; NOT_FOUND before the
 * copy started, five minutes after, and for another admin, session or kind.
 */
export async function takeDataResult(ctx: ServiceContext, producer: DataProducer, identity: TakeDataIdentity, input: TakeDataInput): Promise<TakeDataResult> {
  assertMayTake(ctx, producer)
  const { ticket } = parseInput(TakeDataInput, input)
  if (!ctx.cache) throw new Error('takeDataResult needs the cache port on the context')
  const sessionId = await currentSessionId(ctx, identity.auth, identity.headers)
  const stored = await ctx.cache.get<StoredResult>(resultKey(ticket))
  if (!stored || stored.memberId !== ctx.actor.id || stored.sessionId !== sessionId || stored.kind !== producer.kind) {
    throw notFound({ key: 'team.takeData.errors.noResult' }, 'No copy was started with that confirmation in this session')
  }
  const { memberId: _member, sessionId: _session, kind: _kind, ...result } = stored
  return result
}

/** Tells every active admin, in their own admin language, in the producer's wording. Never throws. */
async function emailAdmins(ctx: ServiceContext, producer: DataProducer, prepared: PreparedData): Promise<void> {
  try {
    if (!await isEmailConfigured(ctx)) return
    const admins = (await activeAdmins(ctx)).map(admin => admin.email)
    const { siteName } = await readSiteSettings(ctx)
    const about = { siteName: siteName || 'SHADE', who: ctx.actor?.name ?? 'An admin' }
    for (const { language, to } of await languageGroups(ctx, admins)) {
      const mail = await prepared.email(db(ctx), language, about)
      await sendEmail(systemContext(ctx, producer.source, ctx.via), { to, ...mail }, { source: producer.source })
    }
  } catch (error) {
    log.error('could not tell the admins about a copy of the instance\'s data', { error, kind: producer.kind })
  }
}
