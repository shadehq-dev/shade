import { and, count, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm'
import type { ServiceContext } from '../../../../kernel/context.ts'
import type { Database, DbOrTx } from '../../../../kernel/db/index.ts'
import type { Paginated } from '../../../../kernel/common.ts'
import { notFound, parseInput } from '../../../../kernel/errors.ts'
import { log } from '../../../../kernel/log.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import { normalizeUuid, pageOf, toIso } from '../../../../kernel/service-helpers.ts'
import { TokenRequestsQuery, type TokenRequest } from '../shared/auth.ts'
import { apiTokenRequests, apiTokens } from './team.sql.ts'
import { db } from './data.ts'

/*
 * A token's recent calls (decision 0010 point 14): what the API tokens screen's Recent calls lists. The API records a
 * call once it is answered (apps/api/src/http/middleware/token-requests.ts) into this process's buffer, which is written
 * in one batch every few seconds or once enough calls wait, and at shutdown; a request never waits for it. Retention
 * (`token-requests`, kept-data.ts) and the cap per token bound what is kept.
 */

/** At most this many calls are kept per token, the newest: a busy token can't fill the database within its period. */
export const TOKEN_REQUESTS_KEPT = 10_000

/** One call as the API records it: the route's pattern, never the path; the client as a keyed hash, never the IP. */
export interface TokenCall {
  tokenId: string
  at: Date
  method: string
  route: string
  status: number
  durationMs: number
  clientKey: string | null
}

/**
 * Writes calls in one insert, then keeps each of their tokens' newest `kept`. Calls of a token revoked meanwhile are
 * left out (its rows went with it). Returns how many were written.
 */
export async function writeTokenRequests(db: DbOrTx, calls: readonly TokenCall[], kept = TOKEN_REQUESTS_KEPT): Promise<number> {
  const ids = [...new Set(calls.map(call => call.tokenId))]
  if (!ids.length) return 0
  const live = new Set((await db.select({ id: apiTokens.id }).from(apiTokens).where(inArray(apiTokens.id, ids))).map(row => row.id))
  const rows = calls.filter(call => live.has(call.tokenId))
  if (!rows.length) return 0
  await db.insert(apiTokenRequests).values(rows)
  for (const id of live) {
    // The oldest beyond the newest `kept`: what is older than the last call kept, found once through the index on
    // (token, time). Never `id in (… offset kept)`: while a new token's statistics still say it has a row or two, the
    // planner runs that subquery once for every row of the token, and a busy token's trim then takes seconds.
    const last = db.select({ at: apiTokenRequests.at, id: apiTokenRequests.id }).from(apiTokenRequests)
      .where(eq(apiTokenRequests.tokenId, id)).orderBy(desc(apiTokenRequests.at), desc(apiTokenRequests.id)).offset(kept - 1).limit(1)
    await db.delete(apiTokenRequests).where(and(eq(apiTokenRequests.tokenId, id), kept > 0
      ? sql`(${apiTokenRequests.at}, ${apiTokenRequests.id}) < (${last})`
      : undefined))
  }
  return rows.length
}

interface TokenRequestLogOptions {
  db: Database
  /** How long a call waits at most before it is written. Default 5 000 ms. */
  flushMs?: number
  /** A batch is written at once when this many calls wait. Default 200. */
  batchRows?: number
  /** At most this many calls wait in memory; more are dropped, with a warning. Default 2 000. */
  maxBuffered?: number
  /** Calls kept per token (`TOKEN_REQUESTS_KEPT`). */
  kept?: number
}

/** The process's buffer of tokens' calls (the runtime's `tokenRequests`). */
export interface TokenRequestLog {
  /** Keeps a call to be written with the next batch. Never throws and never waits. */
  record(call: TokenCall): void
  /** Writes what waits now (shutdown). A failed write is logged, never thrown. */
  flush(): Promise<void>
}

/**
 * One per API process. Writes are batched off the request's path; one batch is written at a time; a failed one is
 * logged and its calls dropped (a log of calls, not a record anyone relies on); the timer never keeps the process alive.
 */
export function createTokenRequestLog(options: TokenRequestLogOptions): TokenRequestLog {
  const flushMs = options.flushMs ?? 5_000
  const batchRows = options.batchRows ?? 200
  const maxBuffered = options.maxBuffered ?? 2_000
  let waiting: TokenCall[] = []
  let dropped = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  /** The batch being written; the next waits for it. Never rejects. */
  let writing: Promise<void> = Promise.resolve()

  function flush(): Promise<void> {
    if (timer) clearTimeout(timer)
    timer = undefined
    writing = writing.then(async () => {
      const calls = waiting
      waiting = []
      if (dropped) {
        log.warn('tokens\' calls dropped: too many waiting to be written', { dropped })
        dropped = 0
      }
      if (!calls.length) return
      try {
        await writeTokenRequests(db(options), calls, options.kept)
      } catch (error) {
        log.error('could not write tokens\' calls', { error, calls: calls.length })
      }
    })
    return writing
  }

  return {
    record(call) {
      if (waiting.length >= maxBuffered) {
        dropped++
        return
      }
      waiting.push(call)
      if (waiting.length >= batchRows) {
        void flush()
      } else if (!timer) {
        timer = setTimeout(() => void flush(), flushMs)
        timer.unref?.()
      }
    },
    flush
  }
}

/** The status range of each class the screen filters by. */
const STATUS_RANGES = { '2xx': [200, 300], '4xx': [400, 500], '5xx': [500, 600] } as const

/**
 * A token's recent calls, newest first, a page at a time, optionally of one status class (the API tokens screen).
 * - Permission: `tokens.read` (admins). NOT_FOUND for an unknown token. Never the client's hash. No audit entry (a read).
 */
export async function listTokenRequests(ctx: ServiceContext, id: string, query: Record<string, unknown>): Promise<Paginated<TokenRequest>> {
  assertCan(ctx.actor, 'tokens.read')
  const parsed = parseInput(TokenRequestsQuery, query)
  const tokenId = normalizeUuid(id)
  const [token] = tokenId ? await db(ctx).select({ id: apiTokens.id }).from(apiTokens).where(eq(apiTokens.id, tokenId)) : []
  if (!token) throw notFound({ key: 'team.errors.tokenNotFound' }, 'Token not found')
  const range = parsed.status ? STATUS_RANGES[parsed.status] : undefined
  const where = and(eq(apiTokenRequests.tokenId, token.id), range ? and(gte(apiTokenRequests.status, range[0]), lt(apiTokenRequests.status, range[1])) : undefined)
  const { limit, offset } = pageOf(parsed)
  const [rows, [total]] = await Promise.all([
    db(ctx).select({
      id: apiTokenRequests.id,
      at: apiTokenRequests.at,
      method: apiTokenRequests.method,
      route: apiTokenRequests.route,
      status: apiTokenRequests.status,
      durationMs: apiTokenRequests.durationMs
    }).from(apiTokenRequests).where(where).orderBy(desc(apiTokenRequests.at), desc(apiTokenRequests.id)).limit(limit).offset(offset),
    db(ctx).select({ value: count() }).from(apiTokenRequests).where(where)
  ])
  return { items: rows.map(row => ({ ...row, at: toIso(row.at) })), total: total?.value ?? 0, page: parsed.page, perPage: parsed.perPage }
}

/** Deletes the calls made before `before` (retention's `token-requests`); returns how many. */
export async function purgeTokenRequests(db: DbOrTx, before: Date): Promise<number> {
  const deleted = await db.execute<{ n: number }>(sql`with gone as (delete from ${apiTokenRequests} where ${apiTokenRequests.at} < ${before} returning 1) select count(*)::int as n from gone`)
  return deleted[0]?.n ?? 0
}
