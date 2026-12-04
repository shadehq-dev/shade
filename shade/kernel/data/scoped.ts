import { PgDatabase, PgTransaction, type PgDialect, type PgTransactionConfig } from 'drizzle-orm/pg-core'
import { PostgresJsSession, PostgresJsTransaction } from 'drizzle-orm/postgres-js'
import type postgres from 'postgres'
import type { DbOrTx, Tx } from '../db/client.ts'
import { log } from '../log.ts'

/*
 * The scoped database handle (decision 0019 point 8.1): every statement it sends runs in a transaction whose
 * `shade.owner` and `shade.tenant` settings (`set_config(…, true)`) name who runs it, so row-level security can tell
 * one module's or module's rows from another's. Made the way `tracedDb` is: the handle is the drizzle database or
 * transaction it was made over (`Object.create`), with another session on it, so every helper typed `DbOrTx` keeps
 * working and `instanceof PgTransaction` still holds. drizzle's session only asks its client for `unsafe(…)`, which
 * the scoped client answers:
 *
 * - On a database (the pool), a statement goes with the settings as one batch ended by one Sync: Postgres runs the two
 *   in one implicit transaction, so the settings last until its end, and the pool may pipeline the batch on any
 *   connection as it does a plain query (no reserved connection, no `BEGIN` or `COMMIT`).
 * - A transaction opened on the handle reserves a connection and sends `BEGIN` (with its isolation level and access
 *   mode: never a later `SET TRANSACTION`, which fails once the settings' `select` ran) and the settings as one simple
 *   query, together with its first statement. The settings are sent again only when a statement's owner differs from
 *   the one the transaction holds: another module's or a module's handle on the same transaction. A savepoint that
 *   rolls back undoes what was set inside it, so the owner is then forgotten and sent with the next statement. A
 *   read-only transaction's `COMMIT` is not waited for: the connection goes back to the pool once it is answered. Once
 *   a statement in it failed (and no savepoint's rollback undid that) it is waited for, so a commit that answers
 *   `ROLLBACK` fails the transaction as a read-write one's does.
 * - A transaction opened on a handle no one scoped (a request's context, through `inTransaction`) is opened the same way
 *   (`unscopedTransaction`): `BEGIN` goes with the first module's settings, and the context's own handle on it names no
 *   owner, so its statements see no row, as the raw handle's do.
 * - On a transaction opened elsewhere (drizzle's or postgres.js's own `transaction`), the handle does not know what
 *   ran on it, so the settings go with every statement.
 *
 * Until row-level security reads the settings nothing depends on them: behaviour is the same as the raw handle's.
 * `$client` is hidden: the pool behind it would run statements outside any scope.
 */

/** The one tenant there is (decision 0019's threat row "a tenant other than the one"). */
export const MAIN_TENANT = 'main'
/** The owner of the kernel's own statements, and of the contexts it makes for core's work. */
export const KERNEL_OWNER = 'kernel'

/**
 * The condition of a row-level security policy (`kernel/upgrades/row-security.ts`): the statement's owner is one of
 * `owners` and its tenant the one there is. One sub-select answering one boolean, so Postgres reads the two settings
 * once per statement (an init plan), never once per row. A statement made without the scoped handle names no owner
 * (`current_setting(…, true)` answers null) and passes no policy. The owners are checked names, written into the SQL.
 */
export function scopeCheckSql(owners: readonly string[]): string {
  if (!owners.length) return 'false'
  for (const owner of owners) if (!OWNER.test(owner)) throw new Error(`scopeCheckSql: ${JSON.stringify(owner)} is no module's or plugin's name`)
  const list = owners.map(owner => `'${owner}'`).join(', ')
  return `(select current_setting('shade.owner', true) in (${list}) and current_setting('shade.tenant', true) = '${MAIN_TENANT}')`
}

/** Who a handle's statements run as: a module's name, `package:<name>` or the kernel, in the tenant. */
export interface Scope {
  readonly owner: string
  readonly tenant: string
}

/** A module's name (`kernel` among them) or a module's, as `package:<name>`. */
const OWNER = /^(package:)?[a-z][a-z0-9-]*$/
const ISOLATION_LEVELS = new Set(['read uncommitted', 'read committed', 'repeatable read', 'serializable'])
const ACCESS_MODES = new Set(['read only', 'read write'])
/** No owner: the scope of an unscoped context's handle on a transaction the scoped handle opened. No policy passes it. */
const NOBODY: Scope = Object.freeze({ owner: '', tenant: '' })
const SETTINGS = 'select set_config(\'shade.owner\', $1::text, true), set_config(\'shade.tenant\', $2::text, true)'

/** Where the statements of a transaction's handles go. */
interface Lane {
  /** The connection: one the handle reserved and opened the transaction on, or a transaction opened elsewhere. */
  readonly sql: postgres.ReservedSql | postgres.TransactionSql
  /** Whether the handle opened the transaction: it then sends `BEGIN` with the first statement and knows the owner set. */
  readonly own: boolean
  /** The `BEGIN` still to send with the first statement; null once sent (or for a transaction opened elsewhere). */
  begin: string | null
  /** The owner the transaction's settings name now; undefined until sent, and after a savepoint rolled back. */
  owner: string | undefined
  /** Statements sent without waiting (savepoints and their release): awaited with the next statement or at the end. */
  pending: Promise<unknown>[]
  /** Set once the transaction committed or rolled back: a statement after that is refused. */
  ended: boolean
  /** Set once a statement on it failed and no savepoint's rollback undid that: its commit may answer `ROLLBACK`. */
  failed: boolean
  savepoints: number
}

/** What a scoped handle was made over: the raw drizzle handle, its transaction's lane (none on the pool), its scope. */
interface Made {
  readonly raw: object
  readonly lane: Lane | null
  readonly scope: Scope
  readonly readOnly: boolean
}

/** drizzle's session as the scoped handle reads it (fields drizzle's types keep internal). */
interface RawSession {
  client: object
  dialect: PgDialect
  options: object
  /** The tables the relational queries know (`drizzle(client, { schema })`); none for SHADE's own handle. */
  schema: ConstructorParameters<typeof PostgresJsSession<postgres.Sql, Record<string, never>, Record<string, never>>>[2]
}

/** drizzle's transaction callback and options, as `Database['transaction']` takes them. */
type Work = (tx: DbOrTx) => Promise<unknown>

const made = new WeakMap<object, Made>()

function madeOf(db: object): Made | undefined {
  for (let current: object | null = db; current; current = Object.getPrototypeOf(current) as object | null) {
    const known = made.get(current)
    if (known) return known
  }
  return undefined
}

/** The drizzle session that holds the connection itself (under a traced session, the one it wraps), if `db` has one. */
function findSession(db: object): RawSession | undefined {
  for (let session = (db as { session?: object }).session; session; session = Object.getPrototypeOf(session) as object | undefined) {
    if (Object.hasOwn(session, 'client')) return session as RawSession
  }
  return undefined
}

function rawSession(db: object): RawSession {
  const session = findSession(db)
  if (!session) throw new Error('scopedDb: this is not a drizzle database or transaction handle')
  return session
}

/**
 * `db` (a database or a transaction handle) with its statements run as `scope.owner` in `scope.tenant`. Over a handle
 * already scoped, the same transaction under another owner. Any tenant but `main` is refused. What is no drizzle handle
 * (a test's stand-in, a context with none) reaches no database and is returned as it is, as `tracedDb` does.
 */
export function scopedDb<D extends DbOrTx>(db: D, scope: Scope): D {
  if (scope.tenant !== MAIN_TENANT) throw new Error(`scopedDb: unknown tenant ${JSON.stringify(scope.tenant)}; this instance has one, '${MAIN_TENANT}'`)
  if (!OWNER.test(scope.owner)) throw new Error(`scopedDb: ${JSON.stringify(scope.owner)} is no module's or plugin's name`)
  if (typeof db !== 'object' || db === null || !findSession(db)) return db
  const known = madeOf(db)
  if (known) return make(db, known.raw, known.lane, { owner: scope.owner, tenant: scope.tenant }, known.readOnly)
  const lane = db instanceof PgTransaction ? elsewhere(rawSession(db).client as postgres.TransactionSql) : null
  return make(db, db, lane, { owner: scope.owner, tenant: scope.tenant }, false)
}

/**
 * `db` with its statements run as `owner` in the one tenant: for a test's fixtures, which fill and read a module's
 * tables as that module, as the module's own functions would under row-level security.
 */
export function asOwner<D extends DbOrTx>(db: D, owner: string): D {
  return scopedDb(db, { owner, tenant: MAIN_TENANT })
}

/** The scope `db`'s statements run with, or undefined for a raw handle. */
export function scopeOf(db: object): Scope | undefined {
  const scope = madeOf(db)?.scope
  return scope === NOBODY ? undefined : scope
}

/**
 * A transaction on `db`, a database handle no one scoped, opened as a scoped handle opens one: a module's handle on it
 * sends `BEGIN` with its settings and its first statement, and its settings again only when the owner changes, where a
 * transaction drizzle opened would need them with every statement. The handle `work` gets names no owner: its own
 * statements see no row under row-level security, as the raw handle's, whichever owner ran before them. Any other
 * handle (scoped, a transaction, a test's stand-in, one whose `transaction` is its own) opens its transaction as it does.
 */
export function unscopedTransaction<T>(db: DbOrTx, work: (tx: Tx) => Promise<T>, config?: PgTransactionConfig): Promise<T> {
  const own = db.transaction !== PgDatabase.prototype.transaction
  if (own || madeOf(db) || db instanceof PgTransaction || !findSession(db)) return db.transaction(work, config)
  return open({ raw: db, lane: null, scope: NOBODY, readOnly: false }, work as Work, config) as Promise<T>
}

/** Whether `db` is a scoped handle on a read-only transaction (opened read-only, or a read-only savepoint of one). */
export function isReadOnlyTransaction(db: object): boolean {
  const known = madeOf(db)
  return !!known?.lane && known.readOnly
}

function make<D extends object>(over: D, raw: object, lane: Lane | null, scope: Scope, readOnly: boolean): D {
  const base = rawSession(raw)
  const client = lane ? laneClient(lane, scope) : poolClient(base.client as postgres.Sql, scope)
  const entry: Made = { raw, lane, scope, readOnly }
  const session = sessionOver(client, base)
  const scoped = Object.create(over, {
    session: { value: session },
    // drizzle's `_.session` (on a database, not a transaction) stays the raw one on purpose: drizzle reads it only to
    // open `$count` and the relational builders' sessions, which `session` and `query` here replace, and no SHADE code
    // reaches `_`. Statements sent through it would run unscoped, and row-level security refuses them every row.
    query: { value: relationalOver((over as { query?: Record<string, object> }).query, session) },
    transaction: { value: (work: Work, config?: PgTransactionConfig) => transaction(entry, work, config) },
    $client: {
      get() {
        throw new Error('A scoped database handle has no client: its statements run only through it')
      }
    }
  }) as D
  made.set(scoped, entry)
  return scoped
}

/**
 * drizzle's relational queries (`db.query.<table>.findMany(…)`) over `session`: each table's builder holds the session
 * it was made with, so the scoped handle gives each one over its own session, or they would run on the raw one.
 */
function relationalOver(query: Record<string, object> | undefined, session: object): Record<string, object> | undefined {
  if (!query) return query
  return Object.fromEntries(Object.entries(query).map(([table, builder]) => [table, Object.create(builder, { session: { value: session } }) as object]))
}

/**
 * A drizzle session over `client`, which answers `unsafe(…)` as postgres.js does: all drizzle's session and prepared
 * queries ask of it (`transaction` is the handle's own). Hence the cast: it is no full `postgres.Sql`.
 */
function sessionOver(client: ScopedClient, base: RawSession): PostgresJsSession<postgres.Sql, Record<string, never>, Record<string, never>> {
  return new PostgresJsSession(client as unknown as postgres.Sql, base.dialect, base.schema, base.options)
}

/**
 * A raw drizzle transaction over `sql`, for a scoped handle to be made over. A reserved connection stands in for a
 * postgres.js transaction: drizzle's session sends statements through `unsafe` alone, and the scoped handle answers
 * `transaction` itself, so the savepoint drizzle would ask of it is never asked.
 */
function transactionOver(sql: postgres.ReservedSql | postgres.TransactionSql, base: RawSession): Tx {
  // postgres.js 4's `TransactionSql` is not a `Sql` in its types, as drizzle's declarations expect.
  const session = new PostgresJsSession(sql as unknown as postgres.Sql, base.dialect, base.schema, base.options)
  return new PostgresJsTransaction(base.dialect, session as unknown as ConstructorParameters<typeof PostgresJsTransaction>[1], base.schema) as unknown as Tx
}

const elsewhere = (sql: postgres.TransactionSql): Lane => ({ sql, own: false, begin: null, owner: undefined, pending: [], ended: false, failed: false, savepoints: 0 })

// --- Statements -----------------------------------------------------------------------------------------------------

interface ScopedClient {
  unsafe: (query: string, parameters?: unknown[], options?: postgres.UnsafeQueryOptions) => Statement
}

type Run = (query: string, parameters: unknown[], options: postgres.UnsafeQueryOptions | undefined, values: boolean) => Promise<unknown>

/** A statement drizzle awaits, as rows or (`values()`) as arrays: sent once, when first awaited. */
class Statement implements PromiseLike<unknown> {
  #values = false
  #running: Promise<unknown> | undefined
  readonly #start: (values: boolean) => Promise<unknown>
  constructor(start: (values: boolean) => Promise<unknown>) {
    this.#start = start
  }

  values(): this {
    this.#values = true
    return this
  }

  then<A = unknown, B = never>(fulfilled?: ((value: unknown) => A | PromiseLike<A>) | null, rejected?: ((reason: unknown) => B | PromiseLike<B>) | null): Promise<A | B> {
    this.#running ??= this.#start(this.#values)
    return this.#running.then(fulfilled, rejected)
  }
}

const clientFor = (run: Run): ScopedClient => ({
  unsafe: (query, parameters = [], options) => new Statement(values => run(query, parameters, options, values))
})

function send(sql: postgres.ReservedSql | postgres.TransactionSql, query: string, parameters: unknown[] = [], options?: postgres.UnsafeQueryOptions, values = false): Promise<unknown> {
  const pending = sql.unsafe(query, parameters as postgres.ParameterOrJSON<never>[], options)
  return (values ? pending.values() : pending).execute()
}

const settings = (sql: postgres.ReservedSql | postgres.TransactionSql, scope: Scope): Promise<unknown> => send(sql, SETTINGS, [scope.owner, scope.tenant], { prepare: true })

/**
 * `begin` and the settings as one simple query: one message, parsed once. The owner and the tenant are written into it,
 * which only their checks in `scopedDb` allow (a name of lowercase letters, digits and dashes; the one tenant).
 */
function opening(begin: string, scope: Scope): string {
  if (!OWNER.test(scope.owner) || scope.tenant !== MAIN_TENANT) throw new Error('scopedDb: an unchecked scope')
  return `${begin}; select set_config('shade.owner', '${scope.owner}', true), set_config('shade.tenant', '${scope.tenant}', true)`
}

/** Waits for every promise in `sent`; the first that failed is thrown once all are done, so the connection is quiet. */
async function settled(sent: Promise<unknown>[]): Promise<unknown[]> {
  const results = await Promise.allSettled(sent)
  const failed = results.find(result => result.status === 'rejected')
  if (failed) throw failed.reason
  return results.map(result => (result as PromiseFulfilledResult<unknown>).value)
}

/** Throws unless `result` (a `COMMIT`'s) says it committed: Postgres answers `ROLLBACK` to the commit of a failed transaction. */
function committed(result: unknown): void {
  if ((result as { command?: string }).command !== 'COMMIT') throw new Error('The transaction was rolled back: a statement in it failed')
}

/**
 * On the pool: the settings and the statement as one batch, ended by one Sync, so Postgres runs them in one implicit
 * transaction (the settings last until its end) and the pool may pipeline them on any connection, as a plain query.
 * The settings are a prepared statement: parsed once per connection, the owner and the tenant sent as parameters.
 */
function poolClient(pool: postgres.Sql, scope: Scope): ScopedClient {
  return clientFor(async (query, parameters, options, values) => {
    const settings = pool.unsafe(SETTINGS, [scope.owner, scope.tenant], { prepare: true })
    const statement = pool.unsafe(query, parameters as postgres.ParameterOrJSON<never>[], options)
    // `values()` marks the query itself (it runs only with the batch); `batch`'s types take only a query answering rows.
    if (values) void statement.values()
    const [, answer] = await pool.batch([settings, statement])
    return answer
  })
}

/** In a transaction: the statement, after what is still to send (`BEGIN`, the settings when the owner differs). */
function laneClient(lane: Lane, scope: Scope): ScopedClient {
  return clientFor(async (query, parameters, options, values) => {
    if (lane.ended) throw new Error('This transaction is over: its handle runs nothing more')
    const sent = lane.pending.splice(0)
    if (lane.begin !== null) {
      // Nobody's first statement needs no settings: a transaction just begun has none.
      sent.push(send(lane.sql, scope === NOBODY ? lane.begin : opening(lane.begin, scope)))
      lane.begin = null
      lane.owner = scope.owner
    } else if (!lane.own || lane.owner !== scope.owner) {
      sent.push(settings(lane.sql, scope))
      if (lane.own) lane.owner = scope.owner
    }
    sent.push(send(lane.sql, query, parameters, options, values))
    try {
      const answers = await settled(sent)
      return answers[answers.length - 1]
    } catch (error) {
      lane.failed = true
      throw error
    }
  })
}

/** Sends `query` on the lane without waiting (after `BEGIN` if it is still to send); its answer is awaited later. */
function queue(lane: Lane, query: string): void {
  if (lane.ended) throw new Error('This transaction is over: its handle runs nothing more')
  if (lane.begin !== null) {
    lane.pending.push(quiet(send(lane.sql, lane.begin)))
    lane.begin = null
  }
  lane.pending.push(quiet(send(lane.sql, query)))
}

/** `promise`, with its failure seen (it is awaited later): never an unhandled rejection meanwhile. */
function quiet(promise: Promise<unknown>): Promise<unknown> {
  promise.catch(() => {})
  return promise
}

// --- Transactions ---------------------------------------------------------------------------------------------------

function beginStatement(config: PgTransactionConfig | undefined): string {
  const modes: string[] = []
  if (config?.isolationLevel) {
    if (!ISOLATION_LEVELS.has(config.isolationLevel)) throw new Error(`Unknown isolation level ${JSON.stringify(config.isolationLevel)}`)
    modes.push(`isolation level ${config.isolationLevel}`)
  }
  if (config?.accessMode) {
    if (!ACCESS_MODES.has(config.accessMode)) throw new Error(`Unknown access mode ${JSON.stringify(config.accessMode)}`)
    modes.push(config.accessMode)
  }
  if (config?.deferrable !== undefined) modes.push(config.deferrable ? 'deferrable' : 'not deferrable')
  return modes.length ? `begin ${modes.join(', ')}` : 'begin'
}

async function transaction(entry: Made, work: Work, config: PgTransactionConfig | undefined): Promise<unknown> {
  if (!entry.lane) return open(entry, work, config)
  if (config?.isolationLevel || config?.deferrable !== undefined) throw new Error('A transaction inside another keeps its isolation level: open it on the database instead')
  if (config?.accessMode === 'read write' && entry.readOnly) throw new Error('A transaction inside a read-only one is read-only too')
  return entry.lane.own ? savepoint(entry, entry.lane, work, config) : savepointElsewhere(entry, entry.lane, work, config)
}

/** A transaction on the pool: a reserved connection, `BEGIN` sent with the first statement, `COMMIT` at the end. */
async function open(entry: Made, work: Work, config: PgTransactionConfig | undefined): Promise<unknown> {
  const begin = beginStatement(config)
  const base = rawSession(entry.raw)
  const reserved = await (base.client as postgres.Sql).reserve()
  const lane: Lane = { sql: reserved, own: true, begin, owner: undefined, pending: [], ended: false, failed: false, savepoints: 0 }
  const raw = transactionOver(reserved, base)
  const begun = () => lane.begin === null
  /** Set once the connection's release waits for a read-only commit's answer. */
  let released = false
  try {
    let result: unknown
    try {
      result = await work(make(raw, raw, lane, entry.scope, config?.accessMode === 'read only'))
      await settled(lane.pending.splice(0))
    } catch (error) {
      lane.ended = true
      await Promise.allSettled(lane.pending.splice(0))
      // The work's error is what the caller needs; a rollback on a connection that broke fails too, and it is gone anyway.
      if (begun()) await reserved.unsafe('rollback').catch(() => {})
      throw error
    }
    lane.ended = true
    if (!begun()) return result
    if (config?.accessMode === 'read only' && !lane.failed) {
      // Nothing to keep: the caller has its answer without waiting for the commit, and the connection goes back to the
      // pool once the commit is answered. A failure is logged; what was read stands. After a failed statement the work
      // caught, the commit is waited for below: it answers `ROLLBACK`, and the caller gets that error.
      released = true
      void reserved.unsafe('commit').then(committed)
        .catch((error: unknown) => log.warn('a read-only transaction did not commit', { error }))
        .finally(() => reserved.release())
      return result
    }
    committed(await reserved.unsafe('commit'))
    return result
  } finally {
    if (!released) reserved.release()
  }
}

/** A transaction inside one the handle opened: a savepoint, sent with the next statement; its rollback forgets the owner. */
async function savepoint(entry: Made, lane: Lane, work: Work, config: PgTransactionConfig | undefined): Promise<unknown> {
  const name = `shade_${++lane.savepoints}`
  const readOnly = entry.readOnly || config?.accessMode === 'read only'
  queue(lane, `savepoint ${name}`)
  if (readOnly && !entry.readOnly) queue(lane, 'set transaction read only')
  const raw = transactionOver(lane.sql, rawSession(entry.raw))
  try {
    const result = await work(make(raw, raw, lane, entry.scope, readOnly))
    queue(lane, `release savepoint ${name}`)
    return result
  } catch (error) {
    await Promise.allSettled(lane.pending.splice(0))
    if (!lane.ended) {
      // Undoes what was set inside it, the settings too: the next statement sends them again.
      lane.owner = undefined
      // A savepoint that was never made (the transaction had failed before it) fails to roll back: the transaction
      // then fails at its commit, and the work's error is the one that says why. One that rolled back was made on a
      // sound transaction, and undid what failed since.
      lane.failed = await lane.sql.unsafe(`rollback to savepoint ${name}`).then(() => false, () => true)
    }
    throw error
  }
}

/** A transaction inside one opened elsewhere: postgres.js's savepoint, which that transaction keeps track of. */
function savepointElsewhere(entry: Made, lane: Lane, work: Work, config: PgTransactionConfig | undefined): Promise<unknown> {
  const readOnly = entry.readOnly || config?.accessMode === 'read only'
  return (lane.sql as postgres.TransactionSql).savepoint(async (inner) => {
    if (readOnly && !entry.readOnly) await inner.unsafe('set transaction read only')
    const raw = transactionOver(inner, rawSession(entry.raw))
    return work(make(raw, raw, elsewhere(inner), entry.scope, readOnly))
  })
}
