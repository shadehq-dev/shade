import * as z from 'zod'

/*
 * What a module's visitor route answers (decision 0015, the modules' starter components): a route may declare its answer
 * as a schema (`ModuleRoute.answer`), so a client island that keeps the answer (`callRoute`'s `result`) has bindings
 * checked when the page is saved, and the editor offers its fields. SHADE checks every answer against the schema before
 * sending it, so the browser never gets more or other than the type says. Answers are what a page shows: text (a URL
 * where the schema says so), numbers, on/off, lists and objects of these, each maybe nothing; a route gives times and
 * prices written out in the visitor's language, or dates and times as ISO text (`z.iso.date()`, `z.iso.datetime()`)
 * that a page writes with `formatDate` in its own language and the site's time zone.
 */

/**
 * What a route answers, as plain data: text (a URL or a date where the schema says so), a number, on/off, a list of one
 * type, an object with named fields, or one of these that may be nothing (`optional`). The website module reads it as
 * its expressions' types, which take these shapes as they are; core needs no editor package for it (decision 0012).
 */
export type AnswerType
  = | { kind: 'text' | 'url' | 'date' | 'number' | 'boolean' }
    | { kind: 'list', item: AnswerType }
    | { kind: 'object', fields: Readonly<Record<string, AnswerType>> }
    | { kind: 'optional', type: AnswerType }

/** The members every object has from `Object.prototype` (`constructor`, `__proto__`…), and `prototype`: never a field's name. */
const OBJECT_MEMBERS: ReadonlySet<string> = new Set([...Object.getOwnPropertyNames(Object.prototype), 'prototype'])

/** How deep an answer's type may go, and how many fields one object may have. */
export const MAX_ANSWER_DEPTH = 8
export const MAX_ANSWER_FIELDS = 64

interface JsonSchema {
  type?: string | string[]
  format?: string
  enum?: unknown[]
  const?: unknown
  anyOf?: JsonSchema[]
  oneOf?: JsonSchema[]
  items?: JsonSchema
  properties?: Record<string, JsonSchema>
  additionalProperties?: JsonSchema | boolean
  required?: string[]
}

/** A route's answer schema as an `AnswerType`, or what keeps it from being one. */
export function answerType(schema: z.ZodType): { type: AnswerType } | { problem: string } {
  let json: JsonSchema
  try {
    json = z.toJSONSchema(schema, { io: 'output', unrepresentable: 'throw' }) as JsonSchema
  } catch {
    return { problem: 'its answer schema can\'t be described (only objects, lists, text, numbers, on/off and nothing)' }
  }
  try {
    return { type: typeOf(json, 0, 'the answer') }
  } catch (error) {
    return { problem: (error as Error).message }
  }
}

const nothing = (schema: JsonSchema) => schema.type === 'null' || (schema.const === null)

function typeOf(schema: JsonSchema, depth: number, at: string): AnswerType {
  if (depth > MAX_ANSWER_DEPTH) throw new Error(`${at} goes deeper than ${MAX_ANSWER_DEPTH} levels`)
  const options = schema.anyOf ?? schema.oneOf
  if (options) {
    // `X | null`, `X.nullable()`: X that may be nothing. Other unions have no one type.
    const things = options.filter(option => !nothing(option))
    if (things.length !== 1) throw new Error(`${at} is one of several types; give it one (that may be nothing)`)
    const type = typeOf(things[0]!, depth, at)
    return things.length < options.length ? maybe(type) : type
  }
  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : []
  const kinds = types.filter(type => type !== 'null')
  if (kinds.length !== 1) throw new Error(`${at} is one of several types, or none; give it one (text, a number, on/off, a list or an object)`)
  const type = one(kinds[0]!, schema, depth, at)
  return kinds.length < types.length ? maybe(type) : type
}

function one(kind: string, schema: JsonSchema, depth: number, at: string): AnswerType {
  switch (kind) {
    case 'string': return { kind: schema.format === 'uri' ? 'url' : schema.format === 'date' || schema.format === 'date-time' ? 'date' : 'text' }
    case 'number':
    case 'integer': return { kind: 'number' }
    case 'boolean': return { kind: 'boolean' }
    case 'array':
      if (!schema.items) throw new Error(`${at} is a list without a type for its items`)
      return { kind: 'list', item: typeOf(schema.items, depth + 1, `${at}'s items`) }
    case 'object': {
      if (schema.additionalProperties !== undefined && schema.additionalProperties !== false) throw new Error(`${at} has fields that aren't named (a record); name each field`)
      const properties = Object.entries(schema.properties ?? {})
      if (properties.length > MAX_ANSWER_FIELDS) throw new Error(`${at} has more than ${MAX_ANSWER_FIELDS} fields`)
      const required = new Set(schema.required ?? [])
      const fields: Record<string, AnswerType> = Object.create(null) as Record<string, AnswerType>
      for (const [name, property] of properties) {
        if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name) || OBJECT_MEMBERS.has(name)) throw new Error(`${at} has a field "${name}" bindings can't read`)
        const type = typeOf(property, depth + 1, `${at}.${name}`)
        fields[name] = required.has(name) ? type : maybe(type)
      }
      return { kind: 'object', fields: { ...fields } }
    }
    default: throw new Error(`${at} is a ${kind}, which a page can't show`)
  }
}

const maybe = (type: AnswerType): AnswerType => type.kind === 'optional' ? type : { kind: 'optional', type }
