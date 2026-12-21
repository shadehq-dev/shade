import { parseInput, validation } from '@shadestack/core/services'
import type { Context } from 'hono'
import * as z from 'zod'

/** A JSON body wrapping an uploaded file (a package) that the service checks itself. */
export const FileBody = z.object({ file: z.unknown() })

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
