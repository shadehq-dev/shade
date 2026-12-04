import { isPrivateField, scrub } from './scrub.ts'

/*
 * Traces (decision 0018 point 11.3): a small port, so core and modules never import OpenTelemetry. Core wraps the work it
 * wants to see in `span(name, attributes, work)`; with no exporter set (the default) that is `work()` and nothing more,
 * and no OpenTelemetry module is loaded. When the operator sets `OTEL_EXPORTER_OTLP_ENDPOINT` the API loads the driver
 * (`apps/api/src/telemetry/`) and sets it here (`configureTrace`); spans and logs then go out over OTLP.
 *
 * Privacy (decision 0018 point 11.6): a span's name and attributes never hold a body, a header, a cookie, an address, a
 * person's id or a token. Core passes fixed names and values it knows (a route's pattern, never the path; a host, never
 * the URL); a module's `ctx.trace` passes `scrub` and the same list of field names the logger never prints.
 *
 * Browser-safe: the admin's bundle reaches this file through `context.ts`, so it imports nothing from Node.
 */

/** What an attribute may hold. */
export type SpanValue = string | number | boolean

/** A span's attributes: plain values, `undefined` ones are left out. */
export type SpanAttributes = Readonly<Record<string, SpanValue | undefined>>

/** What `work` may do to its own span. */
export interface SpanHandle {
  /** Sets an attribute known only while the work runs (a status). */
  set(key: string, value: SpanValue): void
  /** Names the span after the fact (a request: `GET /api/pages/:id`, known once the route matched). */
  rename(name: string): void
  /** Marks the span failed; `type` is an error class or a short word, never a message. */
  fail(type?: string): void
}

export interface SpanOptions {
  /** `server` for a request, `client` for a call out, `consumer` for a job; `internal` (default) otherwise. */
  kind?: 'internal' | 'server' | 'client' | 'consumer'
  /** A `traceparent` to continue: a request that came through the operator's own proxy (checked by `parseTraceParent`). */
  parent?: string
  /** Starts a trace of its own whatever span is active (a request, a job, a schedule run). */
  root?: boolean
  /** `traceparent`s of spans this one follows from (a job: the span that queued it). */
  links?: readonly string[]
}

/** The trace and span ids of the active span. */
export interface ActiveSpan {
  traceId: string
  spanId: string
}

export type TraceLevel = 'debug' | 'info' | 'warn' | 'error'

/** What the API sets when an exporter is on: OpenTelemetry behind this port. */
export interface TraceDriver {
  span: <T>(name: string, attributes: SpanAttributes, options: SpanOptions, work: (span: SpanHandle) => Promise<T> | T) => Promise<T>
  active: () => ActiveSpan | undefined
  /** One log line as an OTLP log record with the active span's ids. `attributes` are already scrubbed. */
  log: (level: TraceLevel, message: string, attributes: Readonly<Record<string, unknown>>) => void
}

let driver: TraceDriver | undefined

/** Sets the driver (the API at start, when an exporter is set; tests). Returns a function that undoes it. */
export function configureTrace(next: TraceDriver | undefined): () => void {
  const before = driver
  driver = next
  return () => {
    driver = before
  }
}

/** Whether spans are being exported: what decides if wrapping work in a span costs anything. */
export const isTracing = (): boolean => driver !== undefined

const NO_SPAN: SpanHandle = { set: () => {}, rename: () => {}, fail: () => {} }

/**
 * Runs `work` in a span. A child of the active span, or of `options.parent`; a trace of its own with `options.root`.
 * Without a driver it just runs `work`. A throw marks the span failed (its class, never its message) and goes on.
 */
export async function span<T>(name: string, attributes: SpanAttributes, work: (span: SpanHandle) => Promise<T> | T, options: SpanOptions = {}): Promise<T> {
  if (!driver) return work(NO_SPAN)
  return driver.span(name, attributes, options, work)
}

/** The active span's ids, or undefined without one (and always without a driver). */
export const activeSpan = (): ActiveSpan | undefined => driver?.active()

/** The id of the trace that is running, or undefined. */
export const currentTraceId = (): string | undefined => activeSpan()?.traceId

/** Passes one log line to the exporter (the logger only). */
export function exportLog(level: TraceLevel, message: string, attributes: Readonly<Record<string, unknown>>): void {
  driver?.log(level, message, attributes)
}

// ── W3C trace context ───────────────────────────────────────────────────────────────────────────────────────

/** `traceparent`: version 00, a trace id, a span id and flags, in lower-case hex (W3C Trace Context, level 1). */
const TRACEPARENT = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/

export interface TraceParent {
  traceId: string
  spanId: string
  /** The flags byte: bit 0 is "sampled". */
  flags: number
}

/**
 * The parts of a `traceparent`, or undefined when it is not valid (wrong length or characters, an all-zero id) or
 * `trust` is false: an incoming header counts only where the operator said the proxy in front is theirs
 * (`SHADE_TRUST_PROXY_IDS`), so a visitor can't join someone else's trace.
 */
export function parseTraceParent(value: string | null | undefined, trust: boolean): TraceParent | undefined {
  if (!trust || !value) return undefined
  const [, traceId, spanId, flags] = TRACEPARENT.exec(value) ?? []
  // The pattern's groups are not optional: a match has all three.
  if (traceId === undefined || spanId === undefined || flags === undefined) return undefined
  if (/^0+$/.test(traceId) || /^0+$/.test(spanId)) return undefined
  return { traceId, spanId, flags: Number.parseInt(flags, 16) }
}

/** The `traceparent` of the active span (to store with a job), or undefined. */
export function currentTraceParent(): string | undefined {
  const active = activeSpan()
  return active ? `00-${active.traceId}-${active.spanId}-01` : undefined
}

// ── ctx.trace ───────────────────────────────────────────────────────────────────────────────────────────────

/** What a module gets as `ctx.trace` (the module SDK's `ModuleTrace`). */
export type TraceFn = <T>(name: string, work: () => Promise<T> | T, attributes?: SpanAttributes) => Promise<T>

const MAX_ATTRIBUTES = 20

/** A module's attributes as they may leave: names and values scrubbed, anything personal or secret left out. */
export function safeAttributes(attributes: SpanAttributes | undefined): Record<string, SpanValue> {
  const out: Record<string, SpanValue> = {}
  for (const [key, value] of Object.entries(attributes ?? {}).slice(0, MAX_ATTRIBUTES)) {
    const name = scrub(key, 64)
    if (value === undefined || isPrivateField(key)) continue
    if (typeof value === 'string') out[name] = scrub(value, 200)
    else if (typeof value === 'number') out[name] = Number.isFinite(value) ? value : 0
    else if (typeof value === 'boolean') out[name] = value
  }
  return out
}

/** `ctx.trace` for a module (or for core's own code with no module): its work in a child span, `plugin` set. */
export function traceFor(plugin?: string): TraceFn {
  return (name, work, attributes) => span(scrub(name, 100), { ...safeAttributes(attributes), ...(plugin ? { plugin } : {}) }, () => work())
}

/** Core's own `ctx.trace`: no module. */
export const trace: TraceFn = traceFor()
