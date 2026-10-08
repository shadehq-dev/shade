import { parseInput, validation } from '@shadecms/shade/core'
import type { Context } from 'hono'
import type * as z from 'zod'

/** Required route parameter, or VALIDATION when missing. */
export function param(c: Context, name: string): string {
  const value = c.req.param(name)
  if (!value) throw validation(`Missing route parameter "${name}"`)
  return value
}

/** JSON body parsed with `schema` (a missing or empty body counts as `{}`). Malformed JSON → VALIDATION. */
export async function body<T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> {
  const text = await c.req.text()
  let json: unknown = {}
  if (text.trim()) {
    try {
      json = JSON.parse(text)
    } catch {
      throw validation('Request body is not valid JSON')
    }
  }
  return parseInput(schema, json)
}

/** Query string parsed with `schema`. Repeated keys arrive as arrays. */
export function query<T extends z.ZodType>(c: Context, schema: T): z.output<T> {
  const all = c.req.queries()
  const flat = Object.fromEntries(Object.entries(all).map(([key, values]) => [key, values.length > 1 ? values : values[0]]))
  return parseInput(schema, flat)
}
