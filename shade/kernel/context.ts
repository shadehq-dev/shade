import { PgTransaction } from 'drizzle-orm/pg-core'
import { moduleActor, moduleReader, systemActor, teamMemberIdOf, type Actor, type Via } from './actor.ts'
import type { Database, DbOrTx } from './db/index.ts'
import { holdersOf, TOKEN_PRESETS, type Holder, type TokenSurface } from './permissions.ts'
import { tracedDb } from './db/traced.ts'
import { isReadOnlyTransaction, KERNEL_OWNER, MAIN_TENANT, scopedDb, scopeOf, unscopedTransaction } from './data/scoped.ts'
import { log, loggerFor, type Logger } from './log.ts'
import { span, trace, traceFor, type TraceFn } from './trace.ts'
import type { Cache, Connections, Counters, ErrorReporter, Leases, Messages, ThreadTasks, WorkQueue } from './ports.ts'
import { filesPort, mailPort, previewsPort, programHostPort, rebuildPort } from './service-ports.ts'
import type { Vault } from './vault.ts'
import type { ReleaseKey } from './modules/release-keys.ts'

/**
 * First argument of every core service. Built per request by the API
 * (`defineShadeHandler`), by the CLI scripts, or by the MCP server.
 * Core never reads globals or env: everything it needs comes through here.
 */
export interface ServiceContext {
  db: Database
  /**
   * `null` for anonymous calls (only login, session/token resolution accept that). On a context the kernel made with a
   * principal (`bindPrincipal`, `forModule`, `asModule`, `systemContext`…) it is that principal's actor, frozen and not
   * writable; what must not be fooled by a context made over it asks `principalOf`.
   */
  actor: Actor | null
  via: Via
  /*
   * The kernel's context names no module (decision 0019 point 1.3, RS10f): the ports a module owns — the files driver,
   * the rebuild trigger, the preview tokens, the programs host, the mail driver — are not fields of the context.
   * Core's callers ask for them in `kernel/service-ports.ts`; a module's context (`forModule`, `asModule`) carries
   * them as lazy getters over the same registry, which is what the module SDK promises on `ctx`.
   */
  /**
   * The id of the request this work started from (decision 0018 point 11.1): set when the API makes the context for a
   * request, and carried by the work the request starts (a queued job runs with it). Absent outside any request.
   */
  requestId?: string
  /**
   * The logger (decision 0018 point 11.2): one JSON line with the request id, scrubbed. On a module's context (`forModule`,
   * `asModule`) every line carries the module's name. Never log a body, a cookie, a token or a person's details.
   */
  log: Logger
  /**
   * Runs work in a span (decision 0018 point 11.3): `ctx.trace('name', work, attributes?)`. On a module's context the span
   * has `plugin` set. The name and attributes are scrubbed, and a field named like a body, a header, a token or a person
   * is left out; never put personal data in them. Without an exporter it runs `work` and nothing more.
   */
  trace: TraceFn
  /** Encrypts stored secrets (module settings). Only services that store secrets need it. */
  vault?: Vault
  /**
   * The module whose code runs with this context (its routes, events, schedules, calls, data sources; decision
   * 0012), set by core when it calls the module (`forModule`). Its own settings are all `getModuleSettings` gives it.
   * Code can set it on a context of its own making, so what decides what a module may do asks `moduleOfContext`.
   */
  plugin?: string
  /**
   * The SMTP host may be an address inside the server's own network (`SHADE_SMTP_ALLOW_INTERNAL`): a relay of the
   * instance's own, or a mail catcher in development. Without it such a host is refused before SHADE connects.
   */
  internalSmtp?: boolean
  /**
   * `SHADE_OIDC_REQUIRED` (decision 0009 point 10): team members other than admins sign in only through an identity
   * provider, so they get no password reset links or invitations. The API sets it; without it, false.
   */
  teamOidcRequired?: boolean
  /** Where the API answers (`SHADE_API_URL`), for links providers call back (a module's webhooks) and scripts frontends load. */
  apiUrl?: string
  /** Where the team opens the admin (`SHADE_ADMIN_URL`, else `SHADE_API_URL`), for links in the team's emails. */
  adminUrl?: string
  /** Where visitors reach `/api/v1/account` (SHADE_ACCOUNT_URL, else SHADE_API_URL), for links in visitor emails. */
  accountUrl?: string
  /**
   * Where a module's outside provider answers instead of its own address, by `<module>.<provider>`
   * (`SHADE_PROVIDER_URLS`, the operator's only, decision 0013 point 3): a local stand-in in tests, or a proxy. The
   * module reads its own with `providerUrl`, and its `fetch` may call that origin.
   */
  providerUrls?: Readonly<Record<string, string>>
  /** Keys modules may be signed with (`SHADE_TRUSTED_MODULE_KEYS`, decision 0011); none when not set. */
  trustedModuleKeys?: readonly { name: string, publicKey: string }[]
  /** The release keys of the image (`release-keys.json`, read at start; decision 0019 point 6.1); none when the list is empty. */
  releaseKeys?: readonly ReleaseKey[]
  /**
   * Trusted modules' thread tasks, each in a worker thread with a time and a memory budget (decision 0013 point 21).
   * The API sets it; without it (scripts, tests, a process's thread) a task runs in this thread (`runThreadTask`).
   */
  threadTasks?: ThreadTasks
  /**
   * Long-lived connections (`wss://` WebSockets, `https://` streams) of the trusted module whose process this is
   * (decision 0014 point 13). Set only on the context of a process; routes, schedules, thread tasks and the sandbox have none.
   */
  connections?: Connections
  /**
   * Copies stored errors to the operator's Sentry-compatible endpoint (decision 0018 point 11.5); the API sets it from
   * `SHADE_ERROR_REPORTING_*`. Without it nothing leaves the instance.
   */
  errorReporter?: ErrorReporter
  /*
   * The ports for work in flight (decision 0007 point 3), made by the API's Redis driver (`apps/api/src/redis/`) or,
   * in tests, `memoryCoordination`. The API sets them. The worker container role's `Scheduler` takes schedules' leases
   * and the background work's status reads the cache (the worker's heartbeat); the queue carries jobs and the counters
   * every rate limit. A trusted module's context (`forModule`, `asModule`) keeps them as they are: a trusted module may
   * do anything SHADE can (decision 0011). The SDK's wrappers (`enqueueJob`, `moduleKv`…) are the supported way in;
   * untrusted modules reach none of them.
   */
  /** Leases: the single-runner lock of schedules and singleton processes. */
  leases?: Leases
  /** The queue's jobs in flight. */
  queue?: WorkQueue
  /** Messages between containers ("re-read"). */
  messages?: Messages
  /** Rate-limit counters. */
  counters?: Counters
  /** A cache of values that can be rebuilt (approval tickets, read models). */
  cache?: Cache
  /**
   * A singleton process's lease token (decision 0013 point 12; module platform design §4.5): it grows with every new
   * holder, so a process whose writes must not race a takeover can store it beside them and refuse a lower one.
   * Set only in a singleton process's context.
   */
  leaseToken?: number
}

/**
 * Who acts on a context, as the kernel recorded it when it made the context (decision 0010 point 1): the actor, frozen;
 * the holders it counts as for the ceilings (`holdersOf`); and the surfaces its token serves (none without a token).
 * Read once per request or job step, never from a property: a context code makes over a recorded one
 * (`Object.create(ctx, { actor: … })`) still has the recorded principal, and a copy (`{ ...ctx }`) has none.
 */
export interface Principal {
  readonly actor: Readonly<Actor> | null
  readonly holders: readonly Holder[]
  readonly surfaces: readonly TokenSurface[]
  /** The tenant it acts in: the one there is, `main` (decision 0019 point 8.1). */
  readonly tenant: string
}

const principals = new WeakMap<object, Principal>()

/** The nearest value `map` holds for `ctx` or a context it was made from, along the prototypes. */
function nearest<T>(map: WeakMap<object, T>, ctx: object): T | undefined {
  for (let current: object | null = ctx; current; current = Object.getPrototypeOf(current) as object | null) {
    const value = map.get(current)
    if (value !== undefined) return value
  }
  return undefined
}

/** A frozen copy of `actor`, its token and lists included: no code changes who acts once the kernel recorded it. */
function frozenActor(actor: Actor | null): Readonly<Actor> | null {
  if (!actor) return null
  return Object.freeze({
    ...actor,
    ...(actor.token ? { token: Object.freeze({ ...actor.token, actions: Object.freeze([...actor.token.actions]) as string[] }) } : {}),
    ...(actor.uses ? { uses: Object.freeze([...actor.uses]) as string[] } : {})
  })
}

/** The descriptor of a recorded context's `actor`: the frozen actor, neither writable nor configurable. */
const actorDescriptor = (actor: Readonly<Actor> | null): PropertyDescriptor => ({ value: actor, enumerable: true, writable: false, configurable: false })

/** Records `ctx`'s principal: its `actor`, which must be the frozen one its descriptor gives. */
function recordPrincipal<C extends object>(ctx: C, actor: Readonly<Actor> | null): C {
  principals.set(ctx, Object.freeze({
    actor,
    holders: Object.freeze(actor ? holdersOf(actor) : []),
    surfaces: Object.freeze(actor?.token ? [...TOKEN_PRESETS[actor.token.kind].surfaces] : []),
    tenant: MAIN_TENANT
  }))
  return ctx
}

/**
 * The principal the kernel recorded for `ctx` or the context it was made from, or null for a context made by hand (a
 * test's, a script's, a copy). What decides who acts reads this, never `ctx.actor`.
 */
export function principalOf(ctx: object): Principal | null {
  return nearest(principals, ctx) ?? null
}

/**
 * The actor of `ctx`'s principal, or, for a context made by hand that has none (tests, scripts), its `actor`: what a
 * service reads when a context code made over a recorded one must not change who acts. The fallback is temporary: it
 * goes once services take the scoped handle built on the principal, and every context then has one.
 */
export function principalActorOf(ctx: Pick<ServiceContext, 'actor'>): Readonly<Actor> | null {
  const principal = principalOf(ctx)
  return principal ? principal.actor : ctx.actor
}

/**
 * Records `actor` as the principal of the request `ctx` was made for (decision 0010 point 1): the API, once it has read
 * the session or the token, or for a module's route nobody signed in for. In place, since the request's context is the
 * object the middleware, the rate limits and the account binding share; `ctx.actor` is the frozen actor from then on,
 * and assigning it throws. A context that already has a principal, or was made from one, is refused: one per request.
 */
export function bindPrincipal<C extends ServiceContext>(ctx: C, actor: Actor | null): C {
  if (principalOf(ctx)) throw new Error('bindPrincipal: this context already has a principal')
  const frozen = frozenActor(actor)
  Object.defineProperty(ctx, 'actor', actorDescriptor(frozen))
  return recordPrincipal(ctx, frozen)
}

/**
 * `ctx` acting as `actor`, a principal the kernel records, in the same request or step: a team member read again for a
 * module's work they started (decision 0010 point 11), the maker of a preview link. `via` replaces the way in when
 * given. Outside the kernel never for a module's own actor or the system's: `asModule` and `systemContext` are.
 */
export function actingAs<C extends ServiceContext>(ctx: C, actor: Actor, via?: Via): C {
  const frozen = frozenActor(actor)
  return recordPrincipal(Object.create(ctx, {
    actor: actorDescriptor(frozen),
    ...(via ? { via: { value: via, enumerable: true } } : {})
  }) as C, frozen)
}

/*
 * What the kernel reads once in a request or a job step and keeps until it ends (decision 0019 point 8.3): a module's
 * capability state, a team member's groups. Each request (the API) and each queued job's try (the worker) opens a step
 * and closes it once answered or done (`closeStep`); a context kept past that (a timer, a body still streaming, work
 * left running) reads every time, as a process, a long-lived connection and a context made by hand do.
 */
const steps = new WeakMap<object, Map<object, Map<string, Promise<unknown>>>>()
const closedSteps = new WeakSet<object>()

/** The open step `ctx` is in, if any. */
function openStepOf(ctx: object): Map<object, Map<string, Promise<unknown>>> | undefined {
  const step = nearest(steps, ctx)
  return step && !closedSteps.has(step) ? step : undefined
}

/** A context for one request or job step, made from `ctx`: what a `stepCache` reads in it is kept until it ends. */
export function openStep<C extends object>(ctx: C): C {
  const step = Object.create(ctx) as C
  steps.set(step, new Map())
  return step
}

/** `ctx` when it is in a step already, else a step of its own: one call that reads the same thing twice reads it once. */
export function inStep<C extends object>(ctx: C): C {
  return openStepOf(ctx) ? ctx : openStep(ctx)
}

/** Ends the step `ctx` is in: what it kept is dropped, and every context made from it reads every time from now on. */
export function closeStep(ctx: object): void {
  const step = nearest(steps, ctx)
  if (!step) return
  step.clear()
  closedSteps.add(step)
}

/** What one owner keeps per step, by key (`stepCache`). */
export interface StepCache<V> {
  /**
   * The value for `key` in `ctx`'s step, read with `load` the first time. Without an open step it reads every time,
   * and inside a transaction too: there it neither uses nor keeps a value, since the transaction may have changed what
   * was read (a capability switched in it) and may roll back. A read-only transaction changes nothing: there it does.
   */
  read(ctx: { db: DbOrTx }, key: string, load: () => Promise<V>): Promise<V>
  /** Forgets `key`, or every key, in `ctx`'s step: after a write that changes what was read. */
  forget(ctx: object, key?: string): void
}

/** A cache kept per request or job step, for one owner: only who holds it reads or clears it. */
export function stepCache<V>(): StepCache<V> {
  const owner = {}
  const keptIn = (ctx: object, make: boolean): Map<string, Promise<unknown>> | undefined => {
    const step = openStepOf(ctx)
    if (!step) return undefined
    let kept = step.get(owner)
    if (!kept && make) step.set(owner, kept = new Map<string, Promise<unknown>>())
    return kept
  }
  return {
    read(ctx, key, load) {
      if (ctx.db instanceof PgTransaction && !isReadOnlyTransaction(ctx.db)) return load()
      const kept = keptIn(ctx, true)
      const known = kept?.get(key) as Promise<V> | undefined
      if (known) return known
      if (!kept) return load()
      const reading = load()
      kept.set(key, reading)
      reading.catch(() => {
        if (kept.get(key) === reading) kept.delete(key)
      })
      return reading
    },
    forget(ctx, key) {
      const kept = keptIn(ctx, false)
      if (key === undefined) kept?.clear()
      else kept?.delete(key)
    }
  }
}

/**
 * The contexts core made for a module's code, with the module each was made for (decision 0011). `ctx.plugin` is
 * only a property: a module's code can set it on a context of its own making (`Object.create(ctx, { plugin: … })`,
 * `{ ...ctx, plugin: … }`). What reads the module to decide what code may do (`actAsModule`, `getModuleSettings`)
 * asks `moduleOfContext` instead, which only knows the contexts `forModule` and `asModule` made. A context
 * `systemContext` made is recorded as no module's (null), so core's own work started in a module's context is never
 * that module's.
 */
const moduleContexts = new WeakMap<object, string | null>()

function recorded<C extends ServiceContext>(ctx: C, plugin: string): C {
  moduleContexts.set(ctx, plugin)
  return ctx
}

/**
 * The module core made this context for (`forModule`, `asModule`), or null when it made none: core's own
 * contexts (`systemContext` too, whatever it was made over), and contexts copied or made up by a module's code. A context derived from one core made (`withDb`, as a
 * transaction does) is still that module's: the nearest context core made along the prototypes decides, never
 * `ctx.plugin`.
 */
export function moduleOfContext(ctx: object): string | null {
  for (let current: object | null = ctx; current; current = Object.getPrototypeOf(current) as object | null) {
    const plugin = moduleContexts.get(current)
    if (plugin !== undefined) return plugin
  }
  return null
}

/**
 * The module core made `ctx` for (`moduleOfContext`), or an error naming `what`: the services that are always a module's
 * own (holds, numbering, terms, locks) refuse core's own contexts and any a module's code made up.
 */
export function requireModuleOfContext(ctx: object, what: string): string {
  const plugin = moduleOfContext(ctx)
  if (!plugin) throw new Error(`${what} needs the context SHADE gave the plugin’s code: not one made up`)
  return plugin
}

/**
 * `ctx` with another database handle, mostly a transaction: what a service does with it is kept exactly when the
 * transaction is (an invoice's file with its order, a reminder with its booking). Without spreading, so the lazy parts
 * stay lazy, and still the module's context it was (`moduleOfContext`). The handle runs as `ctx.db`
 * did (`scopedDb`, its owner and tenant), whoever's it was.
 */
export function withDb<C extends ServiceContext>(ctx: C, db: DbOrTx): C {
  // A transaction is not a `Database` in drizzle's types, but answers everything a service asks of one.
  const plugin = moduleOfContext(ctx)
  const scope = scopeOf(ctx.db)
  const scoped = scope ? scopedDb(db, scope) : db
  return Object.create(ctx, { db: { value: plugin ? tracedDb(scoped, plugin) : scoped, enumerable: true } }) as C
}

/** What `afterCommit` keeps for a transaction `inTransaction` runs: its steps, until it is over. */
interface AfterCommit {
  steps: (() => void | Promise<void>)[]
  open: boolean
}

/**
 * By transaction handle, not by context: any context on the transaction (`withDb`, a copy) finds its steps. A module's
 * handle with its queries traced (`tracedDb`) derives from the transaction, so the lookup follows the prototypes.
 */
const pendingSteps = new WeakMap<object, AfterCommit>()

function pendingOf(db: object): AfterCommit | undefined {
  for (let current: object | null = db; current; current = Object.getPrototypeOf(current) as object | null) {
    const pending = pendingSteps.get(current)
    if (pending) return pending
  }
  return undefined
}

/**
 * Runs `work` in a transaction of `ctx`'s database, with `ctx` on that transaction (`withDb`), then, once it committed,
 * the steps `afterCommit` was given in it, in order. A transaction that rolls back drops them. Inside another
 * `inTransaction` it is a savepoint: its steps join the outer one's when the savepoint holds, and wait for the outer
 * commit. On a context no one scoped, the scoped handle opens it (`unscopedTransaction`): `BEGIN` goes with the first
 * module's settings, and `ctx.db` on it names no owner.
 */
export function inTransaction<C extends ServiceContext, T>(ctx: C, work: (ctx: C) => Promise<T>): Promise<T> {
  return runTransaction(ctx, ctx.db, work)
}

/**
 * `inTransaction` for a request that only reads (the content API's): one read-only transaction (`BEGIN … READ ONLY`,
 * sent with the scope's settings and the first statement), so the settings are sent once a request rather than with
 * every statement (decision 0019 point 8.1). On a handle no one scoped yet it runs as the kernel; a module's or a
 * module's handle on it switches the owner. Nothing in it writes, through the services or with SQL of its own.
 */
export function inReadOnlyTransaction<C extends ServiceContext, T>(ctx: C, work: (ctx: C) => Promise<T>): Promise<T> {
  const db = scopeOf(ctx.db) ? ctx.db : scopedDb(ctx.db, { owner: KERNEL_OWNER, tenant: MAIN_TENANT })
  return runTransaction(ctx, db, work, { accessMode: 'read only' })
}

async function runTransaction<C extends ServiceContext, T>(ctx: C, db: DbOrTx, work: (ctx: C) => Promise<T>, config?: { accessMode: 'read only' }): Promise<T> {
  const outer = pendingOf(ctx.db)
  const mine: AfterCommit = { steps: [], open: true }
  let result: T
  try {
    result = await span('db.transaction', { plugin: moduleOfContext(ctx) ?? undefined }, () => unscopedTransaction(db, (tx) => {
      pendingSteps.set(tx, mine)
      return work(withDb(ctx, tx))
    }, config))
  } finally {
    mine.open = false
  }
  if (outer) {
    outer.steps.push(...mine.steps)
    return result
  }
  for (const step of mine.steps) {
    // The change is kept whatever a step does: a step only tells others about it.
    try {
      await step()
    } catch (error) {
      log.warn('a step after a commit failed', { error })
    }
  }
  return result
}

/**
 * Runs `step` once the change on `ctx` is kept: after the commit of the `inTransaction` that `ctx.db` belongs to (none
 * when it rolls back), or at once when `ctx` is on no transaction. For telling others about a change (waking the queue,
 * realtime updates to pages), never for the change itself. Refused on a transaction opened by hand
 * (`ctx.db.transaction(…)`): SHADE only knows when the transactions it runs commit, so open it with `inTransaction`.
 */
export async function afterCommit(ctx: ServiceContext, step: () => void | Promise<void>): Promise<void> {
  const pending = pendingOf(ctx.db)
  if (pending) {
    if (!pending.open) throw new Error('afterCommit: this transaction is over')
    pending.steps.push(step)
    return
  }
  if (ctx.db instanceof PgTransaction) throw new Error('afterCommit needs a transaction SHADE runs: open it with inTransaction')
  await step()
}

/** `db` (the same database or transaction) with its statements run as module `plugin`, its queries traced. */
export function installedModuleDb<D extends DbOrTx>(db: D, plugin: string): D {
  return tracedDb(scopedDb(db, { owner: `package:${plugin}`, tenant: MAIN_TENANT }), plugin)
}

/**
 * A callback module `plugin` registers for core to call with core's handle: the handle it is given runs as the module
 * (`installedModuleDb`), never as the part that calls it.
 */
export function moduleCallback<A extends unknown[], R>(plugin: string, callback: (db: DbOrTx, ...rest: A) => R): (db: DbOrTx, ...rest: A) => R {
  return (db, ...rest) => callback(installedModuleDb(db, plugin), ...rest)
}

/**
 * The service ports on a module's context, as lazy getters over the kernel's registry (`kernel/service-ports.ts`): the
 * module SDK promises them on `ctx` (`files`, `rebuild`, `mail`, `previews`, `programHost`), supplied from the front
 * door of the module that registered each port. They are not fields of `ServiceContext` — the kernel's context names
 * no module — but a module's context carries them, reading the registered port each time.
 */
function withServicePorts<C extends ServiceContext>(ctx: C): C {
  // On the context itself, and not enumerable: a copy (`{ ...ctx }`) carries the context's own fields but no port —
  // the ports live in the kernel's registry, not on the context — and spreading never reads them.
  Object.defineProperties(ctx, {
    files: { get(this: object) { return filesPort(this) ?? unavailable('files') }, enumerable: false, configurable: true },
    rebuild: { get(this: object) { return rebuildPort(this) ?? unavailable('rebuild') }, enumerable: false, configurable: true },
    mail: { get(this: object) { return mailPort(this) }, enumerable: false, configurable: true },
    previews: { get(this: object) { return previewsPort(this) }, enumerable: false, configurable: true },
    programHost: { get(this: object) { return programHostPort(this) }, enumerable: false, configurable: true }
  })
  return ctx
}

/** What a module's context reads for a port nobody registered: the owning module's front door refuses on it too. */
function unavailable(port: string): never {
  throw new Error(`No ${port} port is registered with the kernel: the API's bootstrap registers it at start`)
}

/**
 * The context a module's code gets: `ctx` with `plugin` set (decision 0012). Without spreading, so lazy parts (files,
 * rebuild) stay lazy. Recorded as made for the module (`moduleOfContext`). Its handle runs as `package:<name>`
 * (`scopedDb`), its queries traced (`tracedDb`).
 *
 * Another module's own actor never carries over (decision 0011): when module A's schedule or public route writes an entry,
 * module B's save check for it acts as B, with B's `uses`, and is audited as `package:B`. An editor's, a token's or the
 * system's actor stays: the check runs for whoever caused the change, with their own rights.
 */
export function forModule<C extends ServiceContext>(ctx: C, plugin: string): C {
  const actor = principalActorOf(ctx)
  const own = actor?.role === 'package' && actor.plugin !== plugin ? frozenActor(moduleActor(plugin)) : undefined
  const made = recorded(withServicePorts(Object.create(ctx, {
    plugin: { value: plugin, enumerable: true },
    log: { value: loggerFor(plugin), enumerable: true },
    trace: { value: traceFor(plugin), enumerable: true },
    db: { value: installedModuleDb(ctx.db, plugin), enumerable: true },
    ...(own ? { actor: actorDescriptor(own) } : {})
  }) as C), plugin)
  return own ? recordPrincipal(made, own) : made
}

/**
 * The context for a module's own work that nobody signed in started (decision 0011): `forModule`, acting as the
 * module's own actor whatever `ctx` had, so it may do what its `uses` lists and nothing more. Its schedules, its public and
 * account routes (a provider's webhook among them) and its form submissions. Recorded like `forModule`'s.
 */
export function asModule<C extends ServiceContext>(ctx: C, plugin: string): C {
  const actor = frozenActor(moduleActor(plugin))
  return recordPrincipal(recorded(withServicePorts(Object.create(ctx, {
    plugin: { value: plugin, enumerable: true },
    log: { value: loggerFor(plugin), enumerable: true },
    trace: { value: traceFor(plugin), enumerable: true },
    db: { value: installedModuleDb(ctx.db, plugin), enumerable: true },
    actor: actorDescriptor(actor)
  }) as C), plugin), actor)
}

/**
 * The account of the request each context was made for, with the module whose account route it is: the module
 * dispatcher records both on the context of an account route before the handler runs (decision 0009). What acts for a
 * account (`assignAccountRole`) asks `requestAccountOf`, so a schedule, a public route, a session route or a context a
 * module made up never acts as an account whose id it merely knows, and another module's code in that request (its
 * checks, called through `forModule`) never acts as the account of a route that isn't its own.
 */
const accountContexts = new WeakMap<object, { account: string, plugin: string }>()

/**
 * Records `accountId` as the account of the request `ctx` was made for, on an account route of `plugin` (the
 * module dispatcher only).
 */
export function bindRequestAccount<C extends object>(ctx: C, accountId: string, plugin: string): C {
  accountContexts.set(ctx, { account: accountId, plugin })
  return ctx
}

/**
 * The account of the request `ctx` was made for, or null: the nearest recorded context along the
 * prototypes decides (`forModule` and transactions derive from it), never a property a module can set. Only for the
 * module whose account route it is (`moduleOfContext`): another module's check running in that request gets null.
 */
export function requestAccountOf(ctx: object): string | null {
  for (let current: object | null = ctx; current; current = Object.getPrototypeOf(current) as object | null) {
    const bound = accountContexts.get(current)
    if (bound !== undefined) return bound.plugin === moduleOfContext(ctx) ? bound.account : null
  }
  return null
}

/**
 * A context derived from `ctx` for the request of `account` (decision 0009): what the module dispatcher hands an account
 * route, for tests (`@shadestack/module-sdk/testing`). `ctx` is a context made for the module
 * (`moduleContext(ctx, 'shop')`), whose account route it stands for; it stays unbound itself.
 */
export function accountRouteContext<C extends ServiceContext>(ctx: C, account: { id: string }): C {
  const plugin = moduleOfContext(ctx)
  if (!plugin) throw new Error('accountRouteContext needs a context made for a plugin: accountRouteContext(moduleContext(ctx, name), account)')
  return bindRequestAccount(Object.create(ctx) as C, account.id, plugin)
}

/**
 * The team member signed in with a session cookie on the request each context was made for, with the module whose
 * session route it is: the module dispatcher records both before the handler runs (decision 0010 point 11). What a
 * trusted module starts for that member to finish later on its own jobs (`startMemberRun`) asks `requestMemberOf`, so a
 * job, a schedule, a token's call or a context a module made up never starts one for a member whose id it merely knows.
 */
const memberContexts = new WeakMap<object, { member: string, plugin: string }>()

/** Records `memberId` as the team member of the session request `ctx` was made for, on a route of `plugin` (the module dispatcher only). */
export function bindRequestMember<C extends object>(ctx: C, memberId: string, plugin: string): C {
  memberContexts.set(ctx, { member: memberId, plugin })
  return ctx
}

/**
 * The team member of the session request `ctx` was made for, or null: the nearest recorded context along the
 * prototypes decides, never a property a module can set, and only for the module whose route it is.
 */
export function requestMemberOf(ctx: object): string | null {
  for (let current: object | null = ctx; current; current = Object.getPrototypeOf(current) as object | null) {
    const bound = memberContexts.get(current)
    if (bound !== undefined) return bound.plugin === moduleOfContext(ctx) ? bound.member : null
  }
  return null
}

/**
 * A context derived from `ctx` for a session request of the team member `ctx.actor` is (decision 0010 point 11): what
 * the module dispatcher hands a session route, for tests (`@shadestack/module-sdk/testing`). `ctx` is a context made for
 * the module, acting as that member.
 */
export function sessionRouteContext<C extends ServiceContext>(ctx: C): C {
  const plugin = moduleOfContext(ctx)
  if (!plugin) throw new Error('sessionRouteContext needs a context made for a plugin: sessionRouteContext(moduleContext(ctx, name))')
  const member = teamMemberIdOf(ctx)
  if (!member) throw new Error('sessionRouteContext needs a context acting as a team member')
  return bindRequestMember(Object.create(ctx) as C, member, plugin)
}

/**
 * The context for core's own work that no person started (decision 0010 point 16): `ctx` acting as the system actor
 * (`systemActor`), audited as `system: <name>`, holding exactly the modules' `system` grants. Without spreading, so lazy
 * The service ports stay lazy. The schedules' and queue's contexts on the worker, sending core's email for a person,
 * reading the site's public addresses. Made over a module's context, it is no module's (`moduleOfContext` is null).
 * Its handle runs as the kernel (`scopedDb`), on the same transaction when `ctx` is on one.
 */
export function systemContext<C extends ServiceContext>(ctx: C, name: string, via: Via = 'cli'): C {
  const actor = frozenActor(systemActor(name))
  const system = Object.create(ctx, {
    db: { value: scopedDb(ctx.db, { owner: KERNEL_OWNER, tenant: MAIN_TENANT }), enumerable: true },
    actor: actorDescriptor(actor),
    via: { value: via, enumerable: true },
    plugin: { value: undefined, enumerable: true }
  }) as C
  // Over a module's context it is no module's (`moduleOfContext`): the system's actions with the module's checks
  // (its email, its capabilities) would mix two identities.
  moduleContexts.set(system, null)
  return recordPrincipal(system, actor)
}

/**
 * The context for core's own work that starts from no context (decision 0010 point 16.2): a trigger with no request
 * behind it, a worker thread's first context. Acting as the system actor (`systemActor`), audited as `system: <name>`,
 * holding exactly what the system holds, with the kernel's logger and tracer (so its lines carry the request id of the
 * work they run in). `ports` are the rest of what the work needs (vault, queue…), copied with their getters
 * so a lazy port stays lazy; `db`, `actor`, `plugin`, `log` and `trace` are never taken from it, and `via` is `'cli'` unless `ports` gives one.
 * `db` is the raw pool: the context's handle is made over it, running as the kernel (`scopedDb`).
 * Where there is a context to start from, use `systemContext` instead.
 */
export function rootContext(db: Database, name: string, ports: Partial<Omit<ServiceContext, 'db' | 'actor' | 'plugin' | 'log' | 'trace'>> = {}): ServiceContext {
  const actor = frozenActor(systemActor(name))
  const kept = Object.getOwnPropertyDescriptors(ports) as PropertyDescriptorMap
  delete kept.plugin
  const context = Object.defineProperties({}, {
    log: { value: log, enumerable: true },
    trace: { value: trace, enumerable: true },
    via: { value: 'cli', enumerable: true },
    ...kept,
    db: { value: scopedDb(db, { owner: KERNEL_OWNER, tenant: MAIN_TENANT }), enumerable: true },
    actor: actorDescriptor(actor)
  }) as ServiceContext
  moduleContexts.set(context, null)
  return recordPrincipal(context, actor)
}

/**
 * The context a module's read models and sandbox bridge run with (decision 0012): `ctx` acting as the module's reader
 * (`moduleReader`: the module's own actor, reading only), recorded as made for the module (`forModule`). Without
 * spreading, so lazy parts stay lazy. `via` replaces the way in when given.
 */
export function moduleReaderContext<C extends ServiceContext>(ctx: C, plugin: string, via?: Via): C {
  return forModule(actingAs(ctx, moduleReader(plugin), via), plugin)
}
