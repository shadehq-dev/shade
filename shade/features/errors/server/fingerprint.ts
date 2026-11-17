import { createHash } from 'node:crypto'
import { scrub } from '../../../kernel/scrub.ts'

/*
 * What the error log keeps of an error, and how errors are grouped (decision 0019). Pure functions: no database.
 *
 * - `scrub` (`kernel/scrub.ts`, shared with the logger) takes out what may be personal or secret before anything is
 *   stored: email addresses, IP addresses, query strings, credentials in URLs, API tokens, bearer and basic credentials,
 *   payment providers' keys.
 * - `fingerprint` groups errors by their name and their top stack frames, normalised so the same error groups together
 *   across deploys (no line numbers, no hashed file names, no hosts); an error without frames groups by its message,
 *   with numbers and ids taken out.
 */

/** How many stack frames decide the group. */
export const FINGERPRINT_FRAMES = 5

export { scrub }

/** The longest message, stack and path the log keeps. */
export const MAX_MESSAGE = 2000
export const MAX_STACK = 10_000
export const MAX_PATH = 500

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
 * reported from a browser, `ErrorReport.group`); without it, the hash is what it always was. A warning is a group of its
 * own too, so it never counts on, or reopens, an error's group; an error's hash is what it always was.
 */
export function fingerprint(input: { source: string, plugin?: string | null, feature?: string | null, name: string, message: string, stack: string | null, group?: string | null, level?: 'error' | 'warning' }): string {
  const frames = topFrames(input.stack)
  const shape = frames.length ? frames.join('\n') : normaliseMessage(input.message)
  const parts = [input.source, input.plugin ?? '', input.name, shape, ...(input.feature ? [`feature:${input.feature}`] : []), ...(input.group ? [`group:${input.group}`] : []), ...(input.level === 'warning' ? ['level:warning'] : [])]
  return createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 32)
}
