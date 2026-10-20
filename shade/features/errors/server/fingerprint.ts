import { createHash } from 'node:crypto'

/*
 * What the error log keeps of an error, and how errors are grouped (decision 0019). Pure functions: no database.
 *
 * - `scrub` takes out what may be personal or secret before anything is stored: email addresses, IP addresses, query
 *   strings, credentials in URLs, API tokens, bearer and basic credentials, payment providers' keys.
 * - `fingerprint` groups errors by their name and their top stack frames, normalised so the same error groups together
 *   across deploys (no line numbers, no hashed file names, no hosts); an error without frames groups by its message,
 *   with numbers and ids taken out.
 */

/** How many stack frames decide the group. */
export const FINGERPRINT_FRAMES = 5

/** The longest message, stack and path the log keeps. */
export const MAX_MESSAGE = 2000
export const MAX_STACK = 10_000
export const MAX_PATH = 500

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g
const IPV4 = /\b(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}\b/g
// IPv6 addresses: full (at least three colons), compressed with groups on both sides of `::`, the loopback, and
// IPv4 addresses written as IPv6.
const IPV6 = /::ffff:(?:\d{1,3}\.){3}\d{1,3}|\b(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}\b|\b(?:[0-9a-f]{1,4}:){1,6}:(?:[0-9a-f]{1,4}:){0,5}[0-9a-f]{1,4}\b|::1\b/gi
// A query string: from `?` to the next space, quote, bracket, hash or colon (so a stack frame keeps its line).
const QUERY = /\?[^\s#'"()<>:]*/g
// A user name and password in a URL (`https://user:secret@host`). Taken out before the email rule, which would keep
// the scheme and the password.
const USERINFO = /\b([a-z][\w+.-]*:\/\/)[^\s/?#@]+@/gi
// SHADE's API tokens (`shd_…`) and bearer values.
const TOKEN = /\bshd_[\w-]+|\b(Bearer)\s+[\w.~+/-]+=*/gi
// HTTP basic credentials: base64 with a digit, `+`, `/`, `=` or a capital after a small letter (so that `Basic
// configuration` stays).
const BASIC = /\b([Bb]asic)\s+(?=[A-Za-z0-9+/]*(?:[0-9+/]|[a-z][A-Z]|=))[A-Za-z0-9+/]{4,}={0,2}/g
// Payment providers' keys: Mollie's `live_…` and `test_…`, Stripe's `sk_live_…`, `pk_test_…` and `rk_live_…`.
const PROVIDER_KEY = /\b(?:[spr]k_)?(?:live|test)_[A-Za-z0-9]{16,}\b/g

/**
 * `text` without email addresses, IP addresses, query strings, credentials in URLs, tokens and keys, cut to `max`
 * characters.
 */
export function scrub(text: string, max: number): string {
  return text
    .replace(QUERY, '')
    .replace(USERINFO, '$1[credentials]@')
    .replace(EMAIL, '[email]')
    .replace(BASIC, '$1 [token]')
    .replace(PROVIDER_KEY, '[token]')
    .replace(TOKEN, (_match, bearer?: string) => (bearer ? `${bearer} [token]` : '[token]'))
    .replace(IPV6, '[ip]')
    .replace(IPV4, '[ip]')
    .slice(0, max)
}

/** A path as the log keeps it: no query string or hash, scrubbed, at most MAX_PATH characters. */
export function cleanPath(path: string): string {
  return scrub(path.split(/[?#]/, 1)[0] ?? '', MAX_PATH)
}

/** What an error is, from whatever was thrown: its name, message and stack. */
export function describeError(error: unknown): { name: string, message: string, stack: string | null } {
  if (error instanceof Error) {
    return { name: error.name || 'Error', message: error.message || '(no message)', stack: error.stack ?? null }
  }
  if (error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string') {
    const { name, message, stack } = error as { name?: unknown, message: string, stack?: unknown }
    return { name: typeof name === 'string' && name ? name : 'Error', message: message || '(no message)', stack: typeof stack === 'string' ? stack : null }
  }
  let text: string
  try {
    text = typeof error === 'string' ? error : JSON.stringify(error) ?? String(error)
  } catch {
    text = String(error)
  }
  return { name: 'NonError', message: text || '(no message)', stack: null }
}

/** A V8 frame (`at fn (file:1:2)`, `at file:1:2`) or a Firefox and Safari one (`fn@file:1:2`). */
const V8_FRAME = /^\s*at (?:(.+?) \()?(.+?)(?::\d+)?(?::\d+)?\)?$/
const GECKO_FRAME = /^\s*([^@\s]*)@(.+?)(?::\d+)?(?::\d+)?$/

/** A file as a frame names it, without what changes between deploys: scheme and host, folders, hashes, lines. */
function normaliseFile(file: string): string {
  const withoutHost = file.replace(/^[a-z][\w+.-]*:\/\/[^/]*/i, '').replace(/^file:\/\//, '')
  const segments = withoutHost.split(/[\\/]/).filter(Boolean)
  return segments.slice(-2).join('/')
    // Build hashes in file names (`index-3fa9b2c1.js`, `chunk.a1b2c3d4.mjs`): six or more letters and digits, one a digit.
    .replace(/[.-](?=[0-9a-z]*\d)[0-9a-z]{6,}(?=\.[a-z]+$)/gi, '.*')
    .replace(/\?.*$/, '')
}

/** Frames of libraries and of Node itself: below the code that failed, and different by how it was reached. */
const LIBRARY = /node_modules|^node:|^internal\//

/**
 * The top frames of a stack, each as `function@file`: SHADE's and the plugin's own code first. Frames of libraries
 * and of Node are only used for an error that has no others (it failed inside a library).
 */
export function topFrames(stack: string | null, count = FINGERPRINT_FRAMES): string[] {
  if (!stack) return []
  const own: string[] = []
  const all: string[] = []
  for (const line of stack.split('\n')) {
    const match = V8_FRAME.exec(line) ?? (line.includes('@') && !line.includes(' ') ? GECKO_FRAME.exec(line) : null)
    if (!match) continue
    const file = match[2] ?? ''
    if (!file || file === 'native' || file === '<anonymous>') continue
    const frame = `${(match[1] ?? '').replace(/^async /, '').trim() || '?'}@${normaliseFile(file)}`
    if (all.length < count) all.push(frame)
    if (!LIBRARY.test(file.replace(/^file:\/\//, ''))) own.push(frame)
    if (own.length >= count) break
  }
  return own.length ? own : all
}

/** A message with what differs between occurrences taken out: ids, numbers, quoted values. */
export function normaliseMessage(message: string): string {
  return message
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>')
    .replace(/\b[0-9a-f]{16,}\b/gi, '<hex>')
    .replace(/(["'`]).*?\1/g, '<value>')
    .replace(/\d+/g, '<n>')
    .slice(0, 500)
}

/**
 * The group an error belongs to: a hash of where it came from (source and plugin), its name, and its top frames, or
 * its normalised message when it has none. `group` keeps a kind of report in groups of its own (a plugin's admin part
 * reported from a browser, `ErrorReport.group`); without it, the hash is what it always was.
 */
export function fingerprint(input: { source: string, plugin?: string | null, name: string, message: string, stack: string | null, group?: string | null }): string {
  const frames = topFrames(input.stack)
  const shape = frames.length ? frames.join('\n') : normaliseMessage(input.message)
  const parts = [input.source, input.plugin ?? '', input.name, shape, ...(input.group ? [`group:${input.group}`] : [])]
  return createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 32)
}
