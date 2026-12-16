import { createHash, randomInt } from 'node:crypto'
import { recordAudit, recordRefusal } from '../../../../kernel/events/index.ts'
import type { ServiceContext } from '../../../../kernel/context.ts'
import { advisoryLock, type DbOrTx } from '../../../../kernel/db/index.ts'
import { teamMembers } from './identity.sql.ts'
import { notFound, parseInput, serviceUnavailable, unauthorized } from '../../../../kernel/errors.ts'
import { hashPassword } from '../../../../kernel/passwords.ts'
import type { Cache } from '../../../../kernel/ports.ts'
import { isUniqueViolation } from '../../../../kernel/service-helpers.ts'
import { assertRoom } from '../../../../modules/operations/limits/server/index.ts'
import { bumpCounter, USAGE_OWNER } from '../../../../kernel/counters/index.ts'
import { OwnerSetupInput } from '../shared/auth.ts'
import { storePasswordHash } from './auth-store.ts'
import { inTransaction } from '../../../../kernel/context.ts'
import { db } from './data.ts'
import type { DataContext } from '../../../../kernel/data/module-data.ts'

/*
 * The owner's account on a fresh instance's first visit (decision 0009 point 2): while no team member exists, the
 * admin's address offers "Create the owner account", guarded by a one-time code the admin container prints in its
 * startup log. Someone who can read that log runs the server, so the code proves the visitor is the operator, not
 * someone who reached a fresh instance first. The code is kept in Redis only as a hash, for an hour, and taken once.
 * Creating the owner locks, then checks under the lock that no team member exists, so two submits never make two.
 */

/**
 * How long a printed code works. A restart prints a new one and leaves the earlier ones to their hour: with several
 * admin containers each printing its own, cancelling on start would cancel a sibling's code.
 */
export const OWNER_CODE_MS = 60 * 60_000

/** Crockford's base32: no I, L, O or U, so a code read off a log is typed without guessing. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
/** Twelve characters: 60 bits, against a guesser held to ten tries a quarter hour. */
const CODE_LENGTH = 12

/**
 * The lock every way of making a team member takes (`createTeamMember` too, so `create-admin` and the admin's Team
 * screen), so the owner's check that no team member exists never misses one being made at that moment.
 */
export const TEAM_CREATION_LOCK = 'team:owner-setup'

const keyOf = (code: string) => `owner-setup:${createHash('sha256').update(code).digest('hex')}`

/** The refusal of a code that is wrong, used or expired: one answer for all three. */
const wrongCode = () => unauthorized({ key: 'team.errors.ownerCodeWrong' }, 'The code is wrong or has expired')
/** Once a team member exists the step is gone, as if it never was. */
const gone = () => notFound({ key: 'common.errors.notFound' }, 'Not found')

/** True while the instance has no team member at all: the only time the owner's account can be made here. */
export async function ownerSetupOpen(ctx: DataContext): Promise<boolean> {
  const [any] = await db(ctx).select({ id: teamMembers.id }).from(teamMembers).limit(1)
  return !any
}

/**
 * A new one-time code for the startup log, or null when a team member exists. Each admin container that starts on a
 * fresh instance prints its own; any of them works until it expires or the owner is made.
 */
export async function issueOwnerSetupCode(ports: { db: DbOrTx, cache: Cache }): Promise<string | null> {
  if (!await ownerSetupOpen(ports)) return null
  const code = Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')
  await ports.cache.set(keyOf(code), true, OWNER_CODE_MS)
  return code.match(/.{4}/g)!.join('-')
}

/**
 * Makes the owner: the instance's first admin, with the password given. NOT_FOUND once any team member exists;
 * UNAUTHORIZED for a wrong, used or expired code, audited as a failed sign-in (method `owner-code`, the IP hashed,
 * never the code). The code is taken under the lock, so it works once; the caller signs the owner in after.
 */
export async function createOwner(ctx: ServiceContext, input: OwnerSetupInput, request: { ip?: string | null } = {}): Promise<{ id: string, email: string }> {
  const { code, email, name, password } = parseInput(OwnerSetupInput, input)
  if (!ctx.cache) throw serviceUnavailable({ key: 'team.errors.ownerNeedsCache' }, 'Creating the owner needs the cache (Redis), where the startup code is kept')
  const cache = ctx.cache
  if (!await ownerSetupOpen(ctx)) throw gone()
  // Looked at first, so a guess costs no password hash; taken for good under the lock below.
  if (!await cache.get<boolean>(keyOf(code))) {
    await codeRefused(ctx, request.ip)
    throw wrongCode()
  }
  const passwordHash = await hashPassword(password)

  let refused = false
  let owner: { id: string, email: string }
  try {
    owner = await inTransaction(ctx, async (inTx) => {
      const tx = db(inTx)
      await advisoryLock(tx, TEAM_CREATION_LOCK)
      if (!await ownerSetupOpen(inTx)) throw gone()
      if (!await cache.take<boolean>(keyOf(code))) {
        refused = true
        throw wrongCode()
      }
      await assertRoom(inTx, 'team-members')
      const [created] = await tx.insert(teamMembers).values({ email, name, role: 'admin' }).returning({ id: teamMembers.id, email: teamMembers.email })
      // The team members counter (RS5h): the owner is an active member too, in the same transaction.
      await bumpCounter(tx, USAGE_OWNER, 'team-members', 1)
      await storePasswordHash(tx, created!.id, passwordHash)
      await recordAudit(inTx, { actor: null, via: ctx.via }, {
        action: 'team.manage',
        targetType: 'team-member',
        targetId: created!.id,
        summary: `Created the owner ${email} (admin) on the first visit`,
        meta: { email, role: 'admin', hasPassword: true, ownerSetup: true }
      })
      return created!
    })
  } catch (error) {
    if (refused) await codeRefused(ctx, request.ip)
    // Someone made a team member another way (the console) meanwhile.
    if (isUniqueViolation(error, 'team_members_email_unique')) throw gone()
    throw error
  }
  return owner
}

/** A wrong code, audited as a failed sign-in so the failed sign-ins' alert counts it (decision 0018). */
async function codeRefused(ctx: ServiceContext, ip: string | null | undefined): Promise<void> {
  await recordRefusal(ctx, {
    kind: 'sign-in',
    via: 'admin',
    subject: 'owner-code',
    windowMs: null,
    action: 'team.login-failed',
    targetType: 'team-member',
    summary: 'Failed owner setup code',
    meta: { email: null, ipHash: ip && ctx.vault ? ctx.vault.hash(ip) : null, method: 'owner-code' }
  })
}
