import { parseInput, validation } from '@shadestack/core/services'
import type { Context } from 'hono'
import * as z from 'zod'

/**
 * A JSON body wrapping an uploaded server package (format 3): the manifest as `file`, and each file's bytes as
 * base64 under `files`, keyed by the path the manifest names. The service verifies every hash against the bytes.
 */
export const FileBody = z.object({ file: z.unknown(), files: z.record(z.string(), z.string()).optional() })

/** The uploaded package's files as path → bytes, decoded from the base64 the body carries. */
export function fileContentsOf(upload: { files?: Record<string, string> }): Map<string, Buffer> {
  const contents = new Map<string, Buffer>()
  for (const [path, base64] of Object.entries(upload.files ?? {})) {
    contents.set(path, Buffer.from(base64, 'base64'))
  }
  return contents
}

/** Required route parameter, or VALIDATION when missing. */
export function param(c: Context, name: string): string {
  const value = c.req.param(name)
  if (!value) throw validation(`Missing route parameter "${name}"`)
  return value
}

/** JSON body parsed with `schema` (a missing or empty body counts as `{}`). Malformed JSON → VALIDATION. */
export async function body<T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> {
  return parseInput(schema, await rawBody(c))
}

/**
 * The JSON body as sent, for a service that parses it itself because it must know which keys were sent: a partial
 * schema with defaults would fill in the missing ones (a partial settings update would reset the webhook). Malformed
 * JSON → VALIDATION; a missing body counts as `{}`.
 */
export async function rawBody(c: Context): Promise<unknown> {
  const text = await c.req.text()
  return text.trim() ? jsonOf(text) : {}
}

/** A body's text as JSON (review API 13): every route reads JSON the same way, malformed JSON → VALIDATION. */
export function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw validation({ key: 'api.errors.bodyNotJson' }, 'Request body is not valid JSON')
  }
}

/** A body's text as JSON when it is JSON, else undefined: for a body that never said it was JSON. */
export function jsonOrNothing(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Whether a request says its body is JSON (`application/json`, `application/…+json`). */
export const sendsJson = (c: Context): boolean => /^application\/(?:[\w.-]+\+)?json\b/i.test(c.req.header('content-type') ?? '')

/**
 * The query string as one value per key, repeated keys as a list. Hono 5 types a key's values as possibly
 * undefined; the URL always gives a present key its values, so the filter only satisfies the type.
 */
export function queryValues(c: Context): Record<string, string | string[]> {
  return Object.fromEntries(
    Object.entries(c.req.queries())
      .filter((entry): entry is [string, string[]] => entry[1] !== undefined)
      .map(([key, values]) => [key, values.length === 1 ? values[0]! : values])
  )
}

/** Query string parsed with `schema`. Repeated keys arrive as arrays. */
export function query<T extends z.ZodType>(c: Context, schema: T): z.output<T> {
  return parseInput(schema, queryValues(c))
}
