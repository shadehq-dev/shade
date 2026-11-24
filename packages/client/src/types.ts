/*
 * What `shade-types` writes (KA17, decision 0004 point 16): the published data of each collection an instance's
 * OpenAPI document describes to a read token, as one TypeScript interface keyed by slug, for
 * `createShadeClient<ShadeCollections>(…)`. Only the JSON Schema SHADE's collections produce (Zod's export of
 * `publishedDataSchema`); anything else is refused, never guessed.
 */

type Schema = Record<string, unknown>

/** The content API's read of one entry, whose answer lists every collection's published entry. */
const ENTRY_PATH = '/api/v1/content/collections/{slug}/{idOrSlug}'

const isObject = (value: unknown): value is Schema => typeof value === 'object' && value !== null && !Array.isArray(value)
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/
const quoted = (text: string) => `'${text.replace(/\\/g, '\\\\').replace(/'/g, '\\\'')}'`
const keyOf = (name: string) => (IDENTIFIER.test(name) ? name : quoted(name))

/** The collections the document describes, and their types as TypeScript. Throws when it describes none or has a schema it cannot write. */
export function collectionTypes(document: unknown): { slugs: string[], source: string } {
  const schema = answerOf(document)
  if (!schema) throw new Error('The OpenAPI document describes no collection. Fetch it with a read token (--token or SHADE_TOKEN), and check the instance has collections with a public API.')
  const variants = (schema.oneOf ?? schema.anyOf ?? [schema]) as unknown[]
  const collections = variants.map((variant) => {
    const properties = isObject(variant) && isObject(variant.properties) ? variant.properties : {}
    const slug = isObject(properties.collection) ? properties.collection.const : undefined
    if (typeof slug !== 'string') throw new Error('The OpenAPI document\'s collection answer names no collection: is it a SHADE instance\'s?')
    return { slug, data: typeOf(properties.data, 2) }
  })
  const source = [
    '// Written by shade-types from the instance\'s OpenAPI document: the published data of each collection with a',
    '// public API the token may read. Write it again when the collections change; do not edit it.',
    'export interface ShadeCollections {',
    ...collections.map(({ slug, data }) => `  ${quoted(slug)}: ${data}`),
    '}',
    ''
  ].join('\n')
  return { slugs: collections.map(collection => collection.slug), source }
}

function answerOf(document: unknown): Schema | undefined {
  const at = (value: unknown, ...keys: string[]): unknown => keys.reduce<unknown>((current, key) => (isObject(current) ? current[key] : undefined), value)
  const schema = at(document, 'paths', ENTRY_PATH, 'get', 'responses', '2XX', 'content', 'application/json', 'schema')
  return isObject(schema) ? schema : undefined
}

/** The TypeScript type of `schema`; `depth` is the indentation of the lines an object's members go on. */
function typeOf(schema: unknown, depth: number): string {
  if (schema === true) return 'unknown'
  if (!isObject(schema)) throw new Error(`shade-types cannot write the schema ${JSON.stringify(schema)}`)
  if ('$ref' in schema) throw new Error(`shade-types cannot write a $ref (${String(schema.$ref)}): SHADE's collection answers have none`)
  if ('const' in schema) return literal(schema.const)
  if (Array.isArray(schema.enum)) return union(schema.enum.map(literal))
  const alternatives = schema.anyOf ?? schema.oneOf
  if (Array.isArray(alternatives)) return union(alternatives.map(alternative => typeOf(alternative, depth)))
  const types: unknown = schema.type
  if (Array.isArray(types)) return union(types.map((type: unknown) => typeOf({ ...schema, type }, depth)))
  switch (schema.type) {
    case 'string': return 'string'
    case 'number':
    case 'integer': return 'number'
    case 'boolean': return 'boolean'
    case 'null': return 'null'
    case 'array': {
      const item = schema.items === undefined ? 'unknown' : typeOf(schema.items, depth)
      return item.includes(' | ') ? `(${item})[]` : `${item}[]`
    }
    case 'object': return objectOf(schema, depth)
    case undefined: return 'properties' in schema ? objectOf(schema, depth) : 'unknown'
    default: throw new Error(`shade-types cannot write the type ${JSON.stringify(schema.type)}`)
  }
}

function objectOf(schema: Schema, depth: number): string {
  const properties = isObject(schema.properties) ? schema.properties : {}
  const required = new Set(Array.isArray(schema.required) ? schema.required : [])
  const extra = schema.additionalProperties
  const open = extra === true || isObject(extra)
  const names = Object.keys(properties)
  // A record: no members of its own.
  if (!names.length) return open ? `Record<string, ${extra === true ? 'unknown' : typeOf(extra, depth)}>` : 'Record<string, never>'
  const indent = '  '.repeat(depth)
  const lines = names.map(name => `${indent}${keyOf(name)}${required.has(name) ? '' : '?'}: ${typeOf(properties[name], depth + 1)}`)
  // Its other keys may hold anything: the named members must fit an index signature, so it says `unknown`.
  if (open) lines.push(`${indent}[key: string]: unknown`)
  return `{\n${lines.join('\n')}\n${'  '.repeat(depth - 1)}}`
}

function literal(value: unknown): string {
  if (typeof value === 'string') return quoted(value)
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return String(value)
  throw new Error(`shade-types cannot write the value ${JSON.stringify(value)}`)
}

/** A union of `types`, each once; one that may be anything makes it `unknown`. */
function union(types: string[]): string {
  const unique = [...new Set(types)]
  return unique.includes('unknown') ? 'unknown' : unique.join(' | ')
}
