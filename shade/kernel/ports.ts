/*
 * The ports of the service context (decision 0003): what the kernel lends every service, defined here and
 * implemented by the parts that own them (storage by media, email drivers by email,
 * the rebuild trigger by publishing). Services depend on these shapes, never on an implementation.
 */
import type { ServiceContext } from './context.ts'
import type { DbOrTx } from './db/index.ts'

/**
 * Where uploaded files live. Implementations: local filesystem and S3-compatible (phase 03).
 * Keys are relative, forward-slash separated paths such as `media/2026/09/abc123.webp`.
 */
export interface FilesDriver {
  /** Writes `body` under `key`, overwriting any existing object. */
  put(key: string, body: Uint8Array, options?: { contentType?: string }): Promise<void>
  /** Reads the object, or returns `null` when it does not exist. */
  get(key: string): Promise<Uint8Array | null>
  /** Deletes the object. Deleting a missing key is not an error. */
  delete(key: string): Promise<void>
  exists(key: string): Promise<boolean>
  /** Absolute public URL for the object. */
  url(key: string): string
}

/** One plain-text email, with the From already decided. */
export interface OutgoingEmail {
  to: string[]
  subject: string
  text: string
  replyTo?: string
  /** Files sent with it (an invoice), each body as base64. */
  attachments?: { filename: string, contentType: string, content: string }[]
  /** Extra headers, only ever set by core itself (bulk mail's `List-Unsubscribe`, decision 0013 point 24); never from a module. */
  headers?: Record<string, string>
  from: { name: string, address: string }
}

/** What a driver knows once a message went out (decision 0013 point 22): its id at the provider, and the recipients refused at once. */
export interface SentEmail {
  /** The provider's id of the message (Brevo's `messageId`), to match a later bounce or complaint to the log. */
  messageId?: string
  /** Recipients the mail server refused with a permanent (5xx) answer while sending: hard bounces. */
  rejected?: string[]
}

/** A bounce or a complaint a provider tells about (decision 0013 point 22): only a hint until the provider confirms it. */
export interface EmailEvent {
  kind: 'hard' | 'soft' | 'complaint'
  /** The address, lower case. */
  address: string
  messageId?: string
}

/** Sending was refused for every recipient with a permanent answer (an SMTP 5xx): hard bounces, never retried. */
export class EmailRejectedError extends Error {
  override readonly name = 'EmailRejectedError'
  readonly addresses: string[]
  readonly code: string
  constructor(addresses: string[], code: string) {
    super(`The mail server refused ${addresses.length === 1 ? 'the address' : 'the addresses'} (${code})`)
    this.addresses = addresses
    this.code = code
  }
}

/** The provider asks to wait: try again after `retryAfterMs` (Brevo's `x-sib-ratelimit-reset`). */
export class EmailRateLimitedError extends Error {
  override readonly name = 'EmailRateLimitedError'
  readonly retryAfterMs: number
  constructor(retryAfterMs: number) {
    super(`The email provider asks to wait ${Math.ceil(retryAfterMs / 1000)} seconds`)
    this.retryAfterMs = retryAfterMs
  }
}

/**
 * Sends one message. Throws with a readable message when delivery fails (`EmailRejectedError` for a permanent refusal
 * of every recipient). A driver whose provider reports bounces and complaints (decision 0013 point 22) also reads its webhook's
 * body (`parseEvent`), confirms an event with the provider (`confirmEvent`), and lists what happened lately
 * (`recentEvents`: the hourly backstop).
 */
export interface EmailDriver {
  send(message: OutgoingEmail): Promise<SentEmail | undefined>
  parseEvent?(body: unknown): EmailEvent | null
  confirmEvent?(event: EmailEvent, now: Date): Promise<boolean>
  recentEvents?(since: Date, now: Date): Promise<EmailEvent[]>
}

/**
 * Asks the frontends to rebuild (decision 0016). Services call `ctx.rebuild.request(...)` after committing a change
 * that affects the live site.
 */
export interface RebuildTrigger {
  /**
   * Requests a rebuild. Returns immediately; never throws into the calling service.
   * @param reason Short human-readable cause, kept with the rebuild (e.g. `publish page "about"`).
   * @param actorId User who caused it, for the log.
   */
  request(reason: string, actorId?: string | null): void
  /** Fires any pending burst now (graceful shutdown, "Rebuild now" button). */
  flush(): Promise<void>
}

/**
 * What a signed preview token says (decision 0012): which module issued it, the record it previews (`subject`, such as
 * a page's id), the version, and the language. Tokens are only ever read back by the module that issued them.
 */
export interface PreviewTokenClaims {
  plugin: string
  subject: string
  versionId: string
  locale?: string | undefined
}

/**
 * Signs and reads preview tokens with the instance's secret, which never leaves this port (decision 0012). The API
 * makes one from APP_SECRET; modules reach it through the SDK (`createPreviewToken`, `readPreviewToken`), which name
 * the module themselves.
 */
export interface PreviewTokens {
  sign(claims: PreviewTokenClaims, now?: Date): { token: string, expiresAt: Date }
  /** The claims of a valid, unexpired token; null for anything else. Never throws. */
  verify(token: string, now?: Date): (PreviewTokenClaims & { exp: number }) | null
  /**
   * Core's own preview tokens (C14: an entry or a version set, E4), valid until `expiresAt` (at most 7 days), signed with a key
   * of their own. Only content delivery's preview service calls these.
   */
  signCore(claims: CorePreviewClaims, expiresAt: Date, now?: Date): { token: string, expiresAt: Date }
  /** The claims of a valid, unexpired core token; null for anything else (a module's token too). Never throws. */
  verifyCore(token: string, now?: Date): (CorePreviewClaims & { exp: number }) | null
}

/** What a core preview token says (C14): the preview part's `CorePreviewPayload` without its expiry. */
export interface CorePreviewClaims {
  v: 1
  target: { kind: 'entry', collection: string, entryId: string, versionId: string } | { kind: 'set', plugin: string, subject: string }
  frontend: string
  locale?: string | undefined
  by: string
  share?: string | undefined
}

/** How a thread task ended (decision 0013 point 21): what it returned, or past its time budget, or it failed. */
export type ThreadTaskResult
  = | { status: 'done', result: unknown }
    | { status: 'timeout', timeoutMs: number }
    | { status: 'failed', error: string }

/** One run of a trusted module's thread task: the module's task by name, its input as plain data, and its budget. */
export interface ThreadTaskRun {
  plugin: string
  task: string
  input: unknown
  timeoutMs: number
  memoryMb: number
  /** The request that asked for it (decision 0018 point 11.1): the thread logs under it. */
  requestId?: string
}

/**
 * Trusted modules' thread tasks (decision 0013 point 21): each run in a worker thread of its own with a time and a
 * memory budget, so slow work (the website's accessibility check) never holds up the API: past the budget the thread
 * is stopped. The API makes one with the thread entry of its build; without it (scripts, tests) a task runs in the
 * calling thread (`runThreadTask`).
 */
export interface ThreadTasks {
  run(run: ThreadTaskRun): Promise<ThreadTaskResult>
}

/** How a long-lived connection stands (decision 0014 point 13.4). */
export type ConnectionState = 'connecting' | 'open' | 'reconnecting' | 'closed' | 'failed'

/** What a connection is: a WebSocket (`wss://`) or a stream read from an `https://` answer. */
export type ConnectionKind = 'websocket' | 'stream'

/** Why a connection that was open ended (`closed` event, decision 0014 points 13.3 and 13.4). */
export type ConnectionCloseReason = 'server' | 'closed' | 'idle' | 'too-large' | 'too-slow' | 'protocol'

/** What a module's process hears of a connection (decision 0014 point 13.4). */
export interface ConnectionHandlers {
  /** The connection opened (the first time, and after each reconnect). */
  open?: (info: { reconnects: number }) => void | Promise<void>
  /**
   * One message (a WebSocket's text as a string, its binary as bytes) or one chunk of a stream (bytes), at most 1 MB,
   * in order and one at a time: the next is not handed over until this returns. A process that cannot keep up gets the
   * connection closed (`too-slow`).
   */
  message: (message: string | Uint8Array) => void | Promise<void>
  /** An open connection ended: closed by the server, idle, too large, too slow, or by `close()`. */
  closed?: (info: { reason: ConnectionCloseReason, code?: number, willReconnect: boolean }) => void
  /** An attempt to connect failed (scrubbed, never the address's path), or the connection was refused and will not come back. */
  failed?: (info: { error: string, willReconnect: boolean }) => void
}

export interface ConnectionOptions extends ConnectionHandlers {
  /** Sent to the address's own origin only (an authorization header; there are no redirects to carry it elsewhere). */
  headers?: Record<string, string>
  /** A WebSocket's subprotocols. */
  protocols?: string[]
  /** `false`: one connection and no more; it ends when it drops or an attempt fails, as a standard socket does (`moduleSocket`). Default: opened again with backoff. */
  reconnect?: boolean
}

/** One long-lived connection a process opened (decision 0014 point 13). */
export interface Connection {
  readonly kind: ConnectionKind
  readonly state: ConnectionState
  /** Sends a WebSocket message (at most 1 MB). False when the connection is not open, so nothing was sent; a stream has no `send`. */
  send(data: string | Uint8Array): boolean
  /** Closes it for good: no reconnect. A WebSocket's close frame carries `code` (1000, or 3000 to 4999; default 1000). Resolves once it ended. */
  close(code?: number): Promise<void>
}

/**
 * `ctx.connections` (decision 0014 point 13): long-lived connections out of a trusted module's process, under the `connections`
 * capability and the same address rules as `moduleFetch`. Only a process's context has it.
 */
export interface Connections {
  /**
   * Opens a `wss://` WebSocket or reads an `https://` stream, to a host the `network` capability's
   * `streams` name. Refused
   * (FORBIDDEN) at once when the capability doesn't cover the address, or when the module already holds 8 connections.
   * Resolves as the first attempt starts: it opens, fails or is refused later, through the handlers; a dropped one is
   * opened again with backoff (1 second doubling to 5 minutes), the rules applied again at each attempt.
   */
  open(url: string | URL, options: ConnectionOptions): Promise<Connection>
}

/** One connection as the Modules page shows it, next to its process (decision 0014 point 13.4). */
export interface ConnectionStatus {
  kind: ConnectionKind
  /** The scheme and host, never the path or query (they can hold a token). */
  target: string
  state: ConnectionState
  /** Attempts since it last held for a minute. */
  reconnects: number
  /** Scrubbed, at most 200 characters. */
  lastError: string | null
}

/**
 * The usage limits' check before a write the kernel makes for a module (decision 0004 point 15): a module's new job
 * (`enqueueJob`), and its event's deliveries (`emit`), under the `queued-jobs` limit, for `adding` of them.
 * CONFLICT past the maximum. The limits part sets it
 * (`setRoomCheck` in `kernel/queue/module-jobs.ts`), so the kernel names no module (decision 0019 point 1.3).
 */
export type RoomCheck = (db: DbOrTx, limit: 'queued-jobs', adding?: number) => Promise<void>

/*
 * What the kernel's fault boundary (`kernel/modules/fault-boundary.ts`, decision 0003 point 20.6) asks of the modules,
 * so the kernel names none (decision 0019 point 1.3). The errors part sets the first two (`setModuleFaultPorts`), the
 * audit part the third (`setModuleSwitchAudit` in `kernel/modules/module-switches.ts`), each when it loads. With one
 * missing, the round and a pause refuse to run rather than pause unseen or count nothing.
 */

/** The errors recorded for each part's schedules and jobs, per hour, from the hour of `from` on (`error_log.feature`). */
export type PartErrorHours = (db: DbOrTx, from: Date) => Promise<{ part: string, hour: Date, count: number }[]>

/** Raises the `module-health` alert as the system: one line per module it names (throttled, emailed and switchable like every alert). */
export type ModuleAlert = (ctx: ServiceContext, finding: { count: number, items: string[] }, now: Date) => Promise<void>

/** One audit entry, written in the transaction (`ctx.db`) of the change it records: a module paused by SHADE. */
export type AuditWrite = (
  ctx: { readonly db: DbOrTx },
  by: Pick<ServiceContext, 'actor' | 'via'>,
  entry: { action: string, targetType: string, targetId?: string | null, summary: string, meta?: Record<string, unknown> }
) => Promise<void>

/*
 * The ports for work in flight (decision 0007 point 3): leases, the queue, messages between containers, counters and
 * the cache. The kernel declares them only; the modules that provide a capability use them, and the driver that implements them
 * on Redis lives in `apps/api/src/redis/` (the only place a Redis client is imported).
 */

/** A lease one holder has (decision 0007 point 3): the single-runner lock of schedules and singleton processes. */
export interface Lease {
  readonly name: string
  /** Grows on every new holder (INCR): writes that must not race a takeover compare it. */
  readonly token: number
  readonly expiresAt: number
  /** Extends the lease; false when it was lost (expired and taken). */
  renew(ttlMs?: number): Promise<boolean>
  /** Gives it up, only if still held by this holder (compare-and-delete). */
  release(): Promise<void>
  /** Aborted when a renewal fails or the lease is released. */
  readonly lost: AbortSignal
}

/** Takes and holds leases. */
export interface Leases {
  /** Takes the lease if nobody holds it (SET NX PX); null otherwise. */
  acquire(name: string, ttlMs: number, holder: string): Promise<Lease | null>
  /** Holds it, renewing every ttlMs/3, until `signal` aborts or the lease is lost. */
  hold(name: string, ttlMs: number, holder: string, signal: AbortSignal): Promise<Lease | null>
  /**
   * Holds again, as `hold` does, a lease this holder lost while its key still holds its value (`<holder>:<token>`): a
   * renewal Redis did not answer. Null when the key changed meanwhile (taken over, or run out).
   */
  resume(name: string, ttlMs: number, holder: string, token: number, signal: AbortSignal): Promise<Lease | null>
  holderOf(name: string): Promise<{ holder: string, expiresAt: number } | null>
  /**
   * Marks `name` as taken by `holder` when nobody took it yet (SET NX PX, no fencing token, never renewed): true for
   * the first holder only, until it expires. A schedule's due time takes one, so one worker runs each due time.
   */
  once(name: string, ttlMs: number, holder: string): Promise<boolean>
}

/** A queued job in flight (decision 0013 point 15). */
export interface QueuedJob {
  id: string
  queue: string
  payload: unknown
  attempt: number
  enqueuedAt: number
  /**
   * When it was first put back for an open breaker without counting a try (`postpone`, decision 0018 point 13.8). Kept
   * while it waits that way, so tries count again after a day; absent for a job never postponed.
   */
  postponedSince?: number
}

/** The queue's jobs in flight (a Redis stream); the outbox, and where a job that gave up shows, are in Postgres. */
export interface WorkQueue {
  /** Adds to the queue now (Redis stream). Inside a transaction, use the outbox (features/queue) instead. */
  add(queue: string, payload: unknown, options?: { delayMs?: number, dedupeKey?: string }): Promise<string>
  /** Claims up to `max` jobs for `consumer`; unacked ones return after `visibilityMs` (XAUTOCLAIM). */
  claim(queue: string, consumer: string, options: { max: number, visibilityMs: number }): Promise<QueuedJob[]>
  ack(queue: string, id: string): Promise<void>
  /** Back in the queue after `delayMs` with attempt + 1. */
  retry(queue: string, job: QueuedJob, delayMs: number): Promise<void>
  /**
   * Back in the queue after `delayMs` with the same attempt (decision 0018 point 13.8): a breaker was open, so the try
   * did not count. Sets `postponedSince` the first time.
   */
  postpone(queue: string, job: QueuedJob, delayMs: number): Promise<void>
  /**
   * Back in the queue with the same attempt, at once or after `delayMs`: its worker stopped before the job was done
   * (decision 0004 point 13.3), or its handler left it to another container (decision 0004 point 6.1), so the try did
   * not count.
   */
  release(queue: string, job: QueuedJob, delayMs?: number): Promise<void>
  depth(queue: string): Promise<{ ready: number, delayed: number, claimed: number }>
  /**
   * Whether the job added under `dedupeKey` is still in the queue (its dedupe key holds from `add` until `ack`): false
   * once Redis restarted and kept nothing, so the outbox sends it again at once.
   */
  holds(queue: string, dedupeKey: string): Promise<boolean>
}

/**
 * The named channels of messages between containers, as keys. A feature that needs one of its own adds it where it
 * lives (`declare module '<path>/kernel/ports' { interface ShadeChannels { mine: true } }`), as manifest parts extend
 * `ShadeModule`, instead of the kernel listing every feature's.
 */
interface ShadeChannels {
  packages: true
  /** Which switchable modules are switched off (decision 0003 point 20.5, `kernel/module-switch.ts`). */
  modules: true
  /** Maintenance mode (decision 0004 point 14, `kernel/maintenance.ts`). */
  maintenance: true
  /** An outside service's breaker was tried now (decision 0018 point 13.10, `kernel/breaker.ts`). */
  breakers: true
  roles: true
  site: true
  sandbox: true
  restart: true
  queue: true
}

/**
 * The channels of messages between containers: a named one, a module's realtime topic, a module's socket topic, or a topic
 * of team members' screens (`team:<topic>`, decision 0014 point 11: who has an entry open, `entries:<slug>:<id>`).
 */
export type ShadeChannel = keyof ShadeChannels | `realtime:${string}` | `socket:${string}` | `team:${string}`

/**
 * A message between containers: it says "re-read", never the truth. Only a socket topic's message (decision 0014 point 15
 * point 4) carries `data`, the JSON text of what a module sent to visitors; Postgres still holds every record.
 */
export interface ShadeMessage {
  kind: string
  version?: string
  data?: string
}

/** Messages between containers (decision 0007 point 3), replacing polling; a slow re-read stays as the safety net. */
export interface Messages {
  /** Tells every process something changed; the message says "re-read", never the truth. */
  publish(channel: ShadeChannel, message: ShadeMessage): Promise<void>
  /** Returns an unsubscribe function. `onReconnect` runs after a lost connection (re-read everything). */
  subscribe(channel: ShadeChannel, handler: (message: ShadeMessage) => void, onReconnect?: () => void): Promise<() => Promise<void>>
}

/** Rate-limit counters (decision 0007 point 3). */
export interface Counters {
  /** One attempt, counted atomically (Lua: INCR, then PEXPIRE on the first), in a fixed window. */
  hit(key: string, window: { limit: number, windowMs: number }): Promise<{ count: number, allowed: boolean, resetAt: number }>
  /** The count in the counter's window now, without counting a hit: 0 once its window ended (or before its first hit). */
  peek(key: string): Promise<number>
  reset(key: string): Promise<void>
  /** The names of the counters whose name starts with `prefix` and whose window has not ended (the Modules page's outbound use). */
  keys(prefix: string): Promise<string[]>
}

/**
 * The values of one owner kept together (a module's cache, decision 0007 point 3): at most `limit` of them; past it, the
 * oldest written is dropped, as a breaker group's least used key is.
 */
export interface CacheGroup {
  name: string
  limit: number
}

/** A cache of values that can be rebuilt. Nothing in it lives forever. */
export interface Cache {
  get<T>(key: string): Promise<T | null>
  /** `ttlMs` is required: nothing in Redis lives forever. In a `group`, past its limit the oldest written value is dropped. */
  set(key: string, value: unknown, ttlMs: number, options?: { group?: CacheGroup }): Promise<void>
  /** Deletes the value; in its `group` (by name), which gives its place back. */
  delete(key: string, options?: { group?: string }): Promise<void>
  /** Single use: returns the value and deletes it in one step (GETDEL), for approval tickets. */
  take<T>(key: string): Promise<T | null>
}

/** A breaker's state (decision 0018 point 13.5). */
export type BreakerState = 'closed' | 'open' | 'half-open'

/** A breaker as a call leaves it. */
export interface BreakerView {
  state: BreakerState
  /** Open: when the next probe may go out; half-open: when the probe's turn ends. Null while closed. */
  retryAt: number | null
  /** When this stretch of being open began; null while closed. */
  since: number | null
  /** True when this call opened a closed breaker. */
  opened: boolean
}

/** How one call through a breaker went. */
export interface BreakerOutcome {
  /** It answered (a 2xx to 4xx, but not a 429); false for a timeout, a connection error, a 5xx (not 501) or a 429. */
  ok: boolean
  /** It was the probe of a half-open breaker. */
  probe: boolean
  /** The last failure, as a status or a reason (`503`, `timeout`): never a path or an answer's text. */
  note?: string
  /** A 429's `Retry-After`, in milliseconds. */
  retryAfterMs?: number
  /** The keys of one owner, at most `limit` (a module's, 50): past it, the least used key is dropped. */
  group?: { name: string, limit: number }
}

/**
 * Circuit breakers for outside services (decision 0018 point 13), one per `<owner>:<host>`, shared by every container role.
 * Each change is one atomic step; nothing in it outlives a quiet stretch (0007 point 5).
 */
export interface Breakers {
  /**
   * Before a call to a breaker this container saw open: refused until its open time ends, then one call at a time goes
   * out as the probe, for `probeMs` (the call's own timeout).
   */
  admit(key: string, probeMs: number): Promise<{ allowed: true, probe: boolean } | { allowed: false, retryAt: number }>
  /** After a call: counted in the 60-second window, opening, closing or reopening the breaker. */
  record(key: string, outcome: BreakerOutcome): Promise<BreakerView>
  /** The breakers that are not closed, oldest stretch first (the admin's list, the alert rule). */
  list(): Promise<BreakerStatus[]>
  /** "Try now" (decision 0018 point 13.10): an open breaker goes half-open with its probe free, so the next call tries. False when it is closed. */
  reset(key: string): Promise<boolean>
}

/** A breaker that is not closed, as the admin lists it: the last failure as a status or a reason only. */
export interface BreakerStatus {
  key: string
  state: Exclude<BreakerState, 'closed'>
  since: number
  retryAt: number
  lastFailure: string | null
}

/** The six ports for work in flight, as one driver (Redis) or the memory ports make them. */
export interface CoordinationPorts {
  leases: Leases
  queue: WorkQueue
  messages: Messages
  counters: Counters
  cache: Cache
  breakers: Breakers
}

/*
 * The client's programs (decision 0006 point 2): the host that runs them beside the instance, `shade-programs`, reached through
 * this port. Its adapter lives in `apps/api/src/orchestrators/host.ts`, so core never names a host; tests use
 * `memoryProgramHost` (features/programs). An instance without a host has no port: programs can be approved there,
 * never run or called.
 */

/** How a program is doing on the host: getting its image, scanning it, running, waiting to restart, failed or stopped. */
export type HostedProgramStatus = 'pulling' | 'scanning' | 'running' | 'restarting' | 'failed' | 'stopped'

/** A program as the host shows it. */
export interface HostedProgram {
  name: string
  status: HostedProgramStatus
  /** Whether it should run: the host starts it again after a restart of its own. */
  desired: 'running' | 'stopped'
  /** `gvisor` for an untrusted program under gVisor, `container` otherwise. */
  isolation: 'gvisor' | 'container'
  restarts: number
  /** Why it failed or was refused, in a sentence (English, from the host). */
  error?: string
  startedAt?: string
}

/** One call to a program (decision 0006 point 2.5): a path on it, never an address. */
export interface ProgramHostCall {
  method: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** A path on the program: `/predict?x=1`. */
  path: string
  /** One of its declared ports; its first when left out. */
  port?: number
  headers?: Readonly<Record<string, string>>
  body?: Uint8Array
  timeoutMs?: number
}

/** What a program answered, through the host. */
export interface ProgramHostAnswer {
  status: number
  headers: Record<string, string>
  body: Uint8Array
}

/** One sample of a program's use on the host (`docker stats`, every half minute). */
export interface ProgramMetricSample {
  at: string
  cpuPercent: number
  memoryBytes: number
  memoryLimitBytes: number
  pids: number
  netRxBytes: number
  netTxBytes: number
  blockReadBytes: number
  blockWriteBytes: number
}

/** A person, as a program that keeps personal data knows them (decision 0017): by address, or by user account ids. */
export type PersonalDataSubject = { email: string } | { accountIds: string[] }

/**
 * Why the host refused or failed: it does not know the program (`NOT_FOUND`), the program's state does not allow it
 * (`CONFLICT`: not running, already running), the request is not one it takes (`VALIDATION`), the program could not be
 * reached or answered wrongly (`BAD_GATEWAY`) or too late (`TIMEOUT`), or the host itself could not be reached or
 * refused SHADE's token (`UNREACHABLE`).
 */
export type ProgramHostErrorCode = 'NOT_FOUND' | 'CONFLICT' | 'VALIDATION' | 'BAD_GATEWAY' | 'TIMEOUT' | 'UNREACHABLE'

/** A refusal or failure of the host, with its own message (English). */
export class ProgramHostError extends Error {
  override name = 'ProgramHostError'
  readonly code: ProgramHostErrorCode
  constructor(code: ProgramHostErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

/** The host of the client's programs (decision 0006 point 2; shade-programs' API). Every method throws `ProgramHostError`. */
export interface ProgramHost {
  list(): Promise<HostedProgram[]>
  /** Registers an approved declaration; a stopped or failed program takes it, a running one is a CONFLICT. */
  register(declaration: unknown, trusted: boolean): Promise<HostedProgram>
  /**
   * Starts it with its token on SHADE's API (step H6: a new one at every start), which the host keeps and gives the
   * container as `SHADE_TOKEN`, beside `SHADE_API_URL`. The answer comes at once; the pull, scan and run go on (follow
   * them with `list`).
   */
  start(name: string, token: string): Promise<HostedProgram>
  stop(name: string): Promise<HostedProgram>
  /** Takes it off the host: stopped, its container and network removed. */
  remove(name: string): Promise<void>
  /** The last `lines` lines of its log, oldest first: its output and the host's own lines about it (step H6). */
  logs(name: string, lines: number): Promise<string[]>
  /** Its use, sampled every half minute, from `since` on (the host's default: the last day), oldest first (step H6). */
  metrics(name: string, since?: string): Promise<ProgramMetricSample[]>
  /** Calls a running program on a port it declared. */
  call(name: string, call: ProgramHostCall): Promise<ProgramHostAnswer>
  /** Finds or erases what a program keeps about one person, on the convention's fixed paths. */
  personalData(name: string, operation: 'find', subject: PersonalDataSubject): Promise<{ records: unknown[] }>
  personalData(name: string, operation: 'erase', subject: PersonalDataSubject): Promise<{ deleted: number }>
}

/**
 * One error as it leaves the instance (decision 0018 point 11.5): the error group's scrubbed fields and nothing else.
 * Never a request or answer body, a header, a cookie, an address, a query string, a person's id or a path with ids.
 * Sent to the operator's error endpoint by the `ErrorReporter` port, or to the forwarding module first.
 */
export interface ReportedError {
  /** The error group's id in the error log. */
  groupId: string
  /** `api`, `hook`, `job`, `sandbox`, `site` or `package:<name>`. */
  source: string
  /** `error` or `warning` (decision 0018 point 2): an error server's level of the same name. */
  level: 'error' | 'warning'
  plugin: string | null
  name: string
  /** The group's latest sample, scrubbed. */
  message: string
  stack: string | null
  /** The request or job the error happened in. */
  requestId: string | null
  /** SHADE's version. */
  version: string
  /**
   * The site build that wrote the sample (a site's error whose report named it), else null: the release of a site's
   * error, where SHADE's version is the release of the rest.
   */
  release: string | null
  /**
   * `browser` when a visitor's or an editor's browser wrote the sample (a site's error, a module's admin part): its text
   * is the browser's, or an attacker's, and goes on as such. Only sent when the operator allowed site errors.
   */
  reported: 'server' | 'browser'
  occurrence: 'new' | 'reopened' | 'repeat'
}

/**
 * Copies stored errors to a Sentry-compatible endpoint (decision 0018 point 11.5), off until `SHADE_ERROR_REPORTING_DSN`
 * is set. The API makes one (`apps/api/src/error-reporting/`); the error log stays the record. Core calls it after an
 * error group is stored, never waits for it, and logs a failing send once and drops it. A forwarding module
 * (`errorForwarding`) is tried before it; this sends only when the module is off, failed to load, declined, failed or
 * timed out.
 */
export interface ErrorReporter {
  /** `SHADE_ERROR_REPORTING_SITE`: errors browsers wrote go out too, through the module as well as `send`. */
  readonly browserErrors: boolean
  /** Sends one error to the operator's endpoint, or throws. Absent while no DSN is set. */
  readonly send?: (error: ReportedError) => Promise<void>
}
