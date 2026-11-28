import { currentRequestId } from './log-context.ts'
import { isPrivateField, scrub } from './scrub.ts'
import { activeSpan, exportLog, isTracing } from './trace.ts'
import { SHADE_VERSION } from './version.ts'

/*
 * The logger (decision 0018 point 11.2): one JSON object per line, on stdout (`debug`, `info`) or stderr (`warn`, `error`),
 * with `time`, `level`, `msg`, `role` (the container role), `version`, `requestId` (of what is running,
 * `log-context.ts`), `plugin` when the code runs for a plugin, and the fields the call gives. No dependency: a log
 * collector reads the lines as they are.
 *
 * Privacy (decision 0018 point 11.6, 11.0018 point 3): the message and every text in the fields go through `scrub`
 * (email addresses, IP addresses, query strings, tokens, credentials), and a field named like something personal or
 * secret (a body, headers, a cookie, a token, a password, an email address, an IP address, a user) is never printed.
 * Plugins' lines pass the same rules (`ctx.log`). The writer is a port: the API sets it at start (`configureLog`),
 * tests read what is written.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

/** Fields of a line: plain data. An error is written as its name, message and stack. */
export type LogFields = Readonly<Record<string, unknown>>

/** What a plugin gets as `ctx.log` (the plugin SDK's `PluginLogger`): the same logger, with the plugin's name on every line. */
export interface Logger {
  debug(message: string, fields?: LogFields): void
  info(message: string, fields?: LogFields): void
  warn(message: string, fields?: LogFields): void
  error(message: string, fields?: LogFields): void
}

/** Where lines go: a complete line without the newline, to stdout or stderr. */
export type LogWriter = (line: string, stream: 'stdout' | 'stderr') => void

export interface LogSettings {
  /** The container role (`SHADE_API_ROLE`), on every line. */
  role?: string
  /** `json` (default), or `text`: readable lines for development (`SHADE_LOG_FORMAT`). */
  format?: 'json' | 'text'
  /** Lines below this level are dropped. Default `info`. */
  level?: LogLevel
  write?: LogWriter
}

const LEVELS: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 }

const toProcess: LogWriter = (line, stream) => {
  process[stream].write(`${line}\n`)
}

interface Settings {
  role: string | undefined
  format: 'json' | 'text'
  level: LogLevel
  write: LogWriter
}

let settings: Settings = { role: undefined, format: 'json', level: 'info', write: toProcess }

/** Sets how this process logs (the API at start, from its config; tests, to read the lines). Returns a function that undoes it. */
export function configureLog(next: LogSettings): () => void {
  const before = settings
  settings = {
    role: next.role ?? before.role,
    format: next.format ?? before.format,
    level: next.level ?? before.level,
    write: next.write ?? before.write
  }
  return () => {
    settings = before
  }
}

const MAX_TEXT = 2000
const MAX_STACK = 4000
const MAX_DEPTH = 3
const MAX_ITEMS = 20

const REDACTED = '[redacted]'

function safeValue(value: unknown, depth: number): unknown {
  if (value === null || value === undefined || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value)
  if (typeof value === 'string') return scrub(value, MAX_TEXT)
  if (typeof value === 'bigint') return String(value)
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString()
  if (value instanceof Error) return safeError(value, depth)
  if (depth >= MAX_DEPTH) return '[…]'
  if (Array.isArray(value)) return value.slice(0, MAX_ITEMS).map(item => safeValue(item, depth + 1))
  if (typeof value === 'object') return safeFields(value as Record<string, unknown>, depth + 1)
  return undefined
}

function safeError(error: Error, depth: number): Record<string, unknown> {
  return {
    name: scrub(error.name || 'Error', 100),
    message: scrub(error.message, MAX_TEXT),
    ...(error.stack ? { stack: scrub(error.stack, MAX_STACK) } : {}),
    ...(error.cause !== undefined && depth < MAX_DEPTH ? { cause: safeValue(error.cause, depth + 1) } : {})
  }
}

function safeFields(fields: Record<string, unknown>, depth = 0): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(fields).slice(0, 50)) {
    if (value === undefined) continue
    out[key] = isPrivateField(key) ? REDACTED : safeValue(value, depth)
  }
  return out
}

const RESERVED = new Set(['time', 'level', 'msg', 'role', 'version', 'requestId', 'traceId', 'spanId', 'plugin', 'fields'])

/** The line a call writes, as an object. */
function record(level: LogLevel, message: string, fields: LogFields | undefined, plugin: string | undefined): Record<string, unknown> {
  const requestId = currentRequestId()
  const active = activeSpan()
  const safe = fields ? safeFields(fields as Record<string, unknown>) : {}
  // A call's own fields never replace the line's: one named like them is kept under `fields`.
  const own: Record<string, unknown> = {}
  const clashing: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(safe)) (RESERVED.has(key) ? clashing : own)[key] = value
  return {
    time: new Date().toISOString(),
    level,
    msg: scrub(message, MAX_TEXT),
    ...(settings.role ? { role: settings.role } : {}),
    version: SHADE_VERSION,
    ...(requestId ? { requestId } : {}),
    // The trace this line belongs to, when an exporter is set and a span is active (decision 0018 point 11.3).
    ...(active ? { traceId: active.traceId, spanId: active.spanId } : {}),
    ...(plugin ? { plugin } : {}),
    ...own,
    ...(Object.keys(clashing).length ? { fields: clashing } : {})
  }
}

/** A line for reading in development: `time LEVEL [role] [plugin] (request id) message key=value …`. */
function readable(line: Record<string, unknown>): string {
  const { time, level, msg, role, version: _version, requestId, plugin, ...rest } = line
  const head = [String(time), String(level).toUpperCase().padEnd(5), role ? `[${String(role)}]` : '', plugin ? `[${String(plugin)}]` : '', requestId ? `(${String(requestId)})` : '', String(msg)].filter(Boolean).join(' ')
  const tail = Object.entries(rest).map(([key, value]) => `${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`).join(' ')
  return tail ? `${head} ${tail}` : head
}

function write(level: LogLevel, message: string, fields: LogFields | undefined, plugin: string | undefined, options: { export?: boolean } = {}): void {
  if (LEVELS[level] < LEVELS[settings.level]) return
  try {
    const line = record(level, message, fields, plugin)
    settings.write(settings.format === 'text' ? readable(line) : JSON.stringify(line), level === 'warn' || level === 'error' ? 'stderr' : 'stdout')
    // Also over OTLP when an exporter is set; the record gets the active span's ids there (decision 0018 point 11.3).
    if (isTracing() && options.export !== false) {
      const { time: _time, level: _level, msg, role: _role, version: _version, traceId: _traceId, spanId: _spanId, ...attributes } = line
      exportLog(level, String(msg), attributes)
    }
  } catch {
    // A line that can't be written (a closed stream) is dropped: logging never fails the work it is about.
  }
}

/** A logger whose lines carry `plugin` when given. */
export function loggerFor(plugin?: string): Logger {
  return {
    debug: (message, fields) => write('debug', message, fields, plugin),
    info: (message, fields) => write('info', message, fields, plugin),
    warn: (message, fields) => write('warn', message, fields, plugin),
    error: (message, fields) => write('error', message, fields, plugin)
  }
}

/** SHADE's own logger: core's and the API's lines, with no plugin. */
export const log: Logger = loggerFor()

/**
 * A line for the container's own log only, never exported over OTLP: what proves its reader runs the server (the
 * owner's setup code, decision 0009 point 2). Written at `warn`, so a level set higher than `info` still shows it.
 */
export function logHereOnly(message: string): void {
  write('warn', message, undefined, undefined, { export: false })
}
