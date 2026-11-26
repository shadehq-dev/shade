import { fileURLToPath } from 'node:url'

/*
 * The versioned API's contract (decision 0004 points 15 and 16): what a client of /api/v1 relies on, taken from the
 * OpenAPI document (`openapi.ts`) and kept in `api-contract.json` at the repository's root, so a change to it shows in
 * review. Per operation: its auth, its parameters, its request body and its answer, as JSON Schema without the words
 * (summaries, descriptions, titles, examples, tags), keys sorted. `contractChanges` compares two contracts and sorts
 * what changed into breaking and additive; a breaking change to /api/v1 comes as /api/v2, and before SHADE's first
 * release the snapshot may take it deliberately, with a release note (`pnpm api:contract --breaking "<note>"`).
 * Core's routes only: a plugin's routes are its own, and the admin API (`/api/…` without a version) is no contract.
 */

type Json = Record<string, unknown>

/** One operation as the contract keeps it. */
export interface ContractOperation {
  /** The security schemes it needs, `|` between alternatives; `none` when it is open. */
  auth: string
  /** `<in> <name>` → whether it is required and its schema. */
  parameters?: Record<string, { required: boolean, schema: unknown }>
  body?: { type: string, required: boolean, schema: unknown }
  /** The answer's schema, where a route describes it (`doc.answer`). */
  answer?: unknown
}

export interface ApiContract {
  $comment: string
  /** Notes per SHADE version on breaking changes taken before the first release. */
  notes: Record<string, string[]>
  /** The security schemes, without their words. */
  schemes: Record<string, unknown>
  /** `<METHOD> <path>` → the operation. */
  operations: Record<string, ContractOperation>
}

/** `api-contract.json`, at the root of the SHADE repository. */
export const CONTRACT_FILE = fileURLToPath(new URL('../../../../api-contract.json', import.meta.url))

const COMMENT = 'What clients of /api/v1 rely on (decision 0004 points 15 and 16), from the OpenAPI document. Written by pnpm api:contract; apps/api/test/http/api-contract.test.ts fails while it differs from the routes. A breaking change comes as /api/v2.'

/** Words, which are no contract. */
const WORDS = new Set(['description', 'title', 'examples', 'example', '$comment', 'summary', 'deprecated'])
const SCHEMA_MAPS = new Set(['properties', 'patternProperties', '$defs', 'definitions'])
const SCHEMA_LISTS = new Set(['anyOf', 'oneOf', 'allOf', 'prefixItems'])
const SCHEMA_ONE = new Set(['items', 'additionalProperties', 'propertyNames', 'not', 'contains', 'if', 'then', 'else'])

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const sortedKeys = <T>(record: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(record).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))

/** A copy with its keys sorted, all the way down. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted)
  if (!isObject(value)) return value
  return sortedKeys(Object.fromEntries(Object.entries(value).map(([key, each]) => [key, sorted(each)])))
}

/** A JSON Schema without its words, keys sorted; a property named like a word stays a property. */
function schemaOf(schema: unknown): unknown {
  if (!isObject(schema)) return schema
  const kept: Json = {}
  for (const [key, value] of Object.entries(schema)) {
    if (WORDS.has(key)) continue
    if (SCHEMA_MAPS.has(key) && isObject(value)) kept[key] = sortedKeys(Object.fromEntries(Object.entries(value).map(([name, each]) => [name, schemaOf(each)])))
    else if (SCHEMA_LISTS.has(key) && Array.isArray(value)) kept[key] = value.map(schemaOf)
    else if (SCHEMA_ONE.has(key)) kept[key] = schemaOf(value)
    else if (key === 'required' && Array.isArray(value)) kept[key] = [...(value as unknown[])].sort()
    else kept[key] = sorted(value)
  }
  return sortedKeys(kept)
}

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']

function operationOf(operation: Json): ContractOperation {
  const security = Array.isArray(operation.security) ? operation.security.filter(isObject) : []
  const auth = security.length ? security.map(each => Object.keys(each).sort().join('+')).sort().join('|') : 'none'
  const parameters = (Array.isArray(operation.parameters) ? operation.parameters : []).filter(isObject)
    .map(parameter => [`${String(parameter.in)} ${String(parameter.name)}`, { required: parameter.required === true, schema: schemaOf(parameter.schema ?? {}) }] as const)
  const requestBody = isObject(operation.requestBody) ? operation.requestBody : null
  const [bodyType, bodyMedia] = requestBody && isObject(requestBody.content) ? Object.entries(requestBody.content).sort(([a], [b]) => a < b ? -1 : 1)[0] ?? [] : []
  const success = isObject(operation.responses) && isObject(operation.responses['2XX']) ? operation.responses['2XX'] : null
  const answer = success && isObject(success.content) && isObject(success.content['application/json']) ? success.content['application/json'].schema : undefined
  return {
    auth,
    ...(parameters.length ? { parameters: sortedKeys(Object.fromEntries(parameters)) } : {}),
    ...(requestBody && bodyType ? { body: { type: bodyType, required: requestBody.required === true, schema: schemaOf(isObject(bodyMedia) ? bodyMedia.schema ?? {} : {}) } } : {}),
    ...(answer !== undefined ? { answer: schemaOf(answer) } : {})
  }
}

/** The contract of an OpenAPI document; `notes` are carried over from the snapshot. */
export function apiContractOf(document: Json, notes: Record<string, string[]> = {}): ApiContract {
  const operations: [string, string, ContractOperation][] = []
  for (const [path, item] of Object.entries(isObject(document.paths) ? document.paths : {})) {
    if (!isObject(item)) continue
    for (const method of METHODS) if (isObject(item[method])) operations.push([path, method, operationOf(item[method])])
  }
  operations.sort(([pathA, methodA], [pathB, methodB]) => pathA !== pathB ? (pathA < pathB ? -1 : 1) : METHODS.indexOf(methodA) - METHODS.indexOf(methodB))
  const components = isObject(document.components) ? document.components : {}
  const schemes = isObject(components.securitySchemes) ? components.securitySchemes : {}
  return {
    $comment: COMMENT,
    notes: sortedKeys(notes),
    schemes: sortedKeys(Object.fromEntries(Object.entries(schemes).map(([name, scheme]) => [name, schemaOf(scheme)]))),
    operations: Object.fromEntries(operations.map(([path, method, operation]) => [`${method.toUpperCase()} ${path}`, operation]))
  }
}

/** What changed between two contracts, in words, each list sorted. */
export interface ContractChanges {
  breaking: string[]
  additive: string[]
}

type Side = 'request' | 'response'
interface Found { breaking: string[], additive: string[] }

const same = (a: unknown, b: unknown) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b))
const typeOfValue = (value: unknown) => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value === 'object' ? 'object' : typeof value

/** A schema as its alternatives: `anyOf`/`oneOf` flattened, `type: [a, b]` split, each keyed by what it is. */
function variantsOf(schema: unknown): Map<string, Json> {
  const flat: Json[] = []
  const add = (each: unknown) => {
    if (!isObject(each)) return void flat.push(each === false ? { not: {} } : {})
    const list = each.anyOf ?? each.oneOf
    if (Array.isArray(list)) return void list.forEach(add)
    if (Array.isArray(each.type)) return void each.type.forEach(type => flat.push({ ...each, type }))
    flat.push(each)
  }
  add(schema)
  const variants = new Map<string, Json>()
  for (const variant of flat) {
    let key = typeof variant.type === 'string'
      ? variant.type
      : 'const' in variant ? typeOfValue(variant.const) : Array.isArray(variant.enum) && variant.enum.length ? typeOfValue(variant.enum[0]) : 'any'
    if (key === 'object' && isObject(variant.properties)) {
      const tags = Object.entries(variant.properties).filter(([, each]) => isObject(each) && 'const' in each).map(([name, each]) => `${name}=${JSON.stringify((each as Json).const)}`)
      if (tags.length) key += `{${tags.sort().join(',')}}`
    }
    let unique = key
    for (let n = 2; variants.has(unique); n++) unique = `${key}#${n}`
    variants.set(unique, variant)
  }
  return variants
}

const valuesOf = (variant: Json): unknown[] | null => Array.isArray(variant.enum) ? variant.enum : 'const' in variant ? [variant.const] : null
const LOWER = ['minLength', 'minimum', 'exclusiveMinimum', 'minItems', 'minProperties']
const UPPER = ['maxLength', 'maximum', 'exclusiveMaximum', 'maxItems', 'maxProperties']
const EXACT = ['pattern', 'format', 'multipleOf']
const HANDLED = new Set(['type', 'enum', 'const', 'properties', 'required', 'additionalProperties', 'items', 'propertyNames', 'default', ...LOWER, ...UPPER, ...EXACT])

function compareSchema(before: unknown, after: unknown, where: string, side: Side, found: Found): void {
  const [b, a] = [variantsOf(before), variantsOf(after)]
  const request = side === 'request'
  if (b.has('any') && !a.has('any')) {
    // Accepting less is breaking; an answer described more closely is not.
    ;(request ? found.breaking : found.additive).push(`${where}: ${request ? 'accepts only' : 'now described as'} ${[...a.keys()].join(' or ')}`)
    return
  }
  if (!b.has('any') && a.has('any')) {
    ;(request ? found.additive : found.breaking).push(`${where}: ${request ? 'now accepts anything' : 'may now be anything'}`)
    return
  }
  for (const [key, variant] of b) {
    if (a.has(key)) compareVariant(variant, a.get(key)!, where, side, found)
    else found.breaking.push(`${where}: ${request ? 'no longer accepts' : 'may no longer be'} ${key}`)
  }
  for (const key of a.keys()) {
    if (!b.has(key)) (request ? found.additive : found.breaking).push(`${where}: ${request ? 'now also accepts' : 'may now be'} ${key}`)
  }
}

// Values: one removed breaks both ways; one added is additive.
function compareValues(b: Json, a: Json, where: string, side: Side, found: Found): void {
  const request = side === 'request'
  const [valuesB, valuesA] = [valuesOf(b), valuesOf(a)]
  if (valuesB && valuesA) {
    for (const value of valuesB) if (!valuesA.some(each => same(each, value))) found.breaking.push(`${where}: value ${JSON.stringify(value)} removed`)
    for (const value of valuesA) if (!valuesB.some(each => same(each, value))) found.additive.push(`${where}: value ${JSON.stringify(value)} added`)
  } else if (valuesB) (request ? found.additive : found.breaking).push(`${where}: no longer limited to ${valuesB.map(value => JSON.stringify(value)).join(', ')}`)
  else if (valuesA) (request ? found.breaking : found.additive).push(`${where}: now limited to ${valuesA.map(value => JSON.stringify(value)).join(', ')}`)
}

// Limits: tighter breaks a request; an answer's limits are recorded.
function compareLimits(b: Json, a: Json, where: string, side: Side, found: Found): void {
  const request = side === 'request'
  const limit = (key: string, tighter: boolean, loosened: boolean) => {
    if (tighter) (request ? found.breaking : found.additive).push(`${where}: ${key} ${b[key] === undefined ? `added: ${String(a[key])}` : `tightened from ${String(b[key])} to ${String(a[key])}`}`)
    else if (loosened) found.additive.push(`${where}: ${key} ${a[key] === undefined ? `removed (was ${String(b[key])})` : `loosened from ${String(b[key])} to ${String(a[key])}`}`)
  }
  for (const key of LOWER) {
    const [x, y] = [b[key], a[key]] as [number | undefined, number | undefined]
    limit(key, y !== undefined && (x === undefined || y > x), x !== undefined && (y === undefined || y < x))
  }
  for (const key of UPPER) {
    const [x, y] = [b[key], a[key]] as [number | undefined, number | undefined]
    limit(key, y !== undefined && (x === undefined || y < x), x !== undefined && (y === undefined || y > x))
  }
  for (const key of EXACT) {
    if (same(b[key], a[key])) continue
    limit(key, a[key] !== undefined, a[key] === undefined)
  }
}

function compareDefault(b: Json, a: Json, where: string, found: Found): void {
  if (!same(b.default, a.default)) found.additive.push(`${where}: default ${b.default === undefined ? 'added' : a.default === undefined ? 'removed' : 'changed'}`)
}

function compareFields(b: Json, a: Json, where: string, side: Side, found: Found): void {
  const request = side === 'request'
  const propsB = isObject(b.properties) ? b.properties : {}
  const propsA = isObject(a.properties) ? a.properties : {}
  const requiredB = new Set(Array.isArray(b.required) ? b.required as string[] : [])
  const requiredA = new Set(Array.isArray(a.required) ? a.required as string[] : [])
  for (const name of Object.keys(propsB)) {
    const field = `${where}.${name}`
    if (!(name in propsA)) {
      found.breaking.push(`${field}: a ${side} field removed`)
      continue
    }
    if (request && !requiredB.has(name) && requiredA.has(name)) found.breaking.push(`${field}: now required`)
    if (request && requiredB.has(name) && !requiredA.has(name)) found.additive.push(`${field}: now optional`)
    if (!request && requiredB.has(name) && !requiredA.has(name)) found.breaking.push(`${field}: may now be missing`)
    if (!request && !requiredB.has(name) && requiredA.has(name)) found.additive.push(`${field}: now always there`)
    compareSchema(propsB[name], propsA[name], field, side, found)
  }
  for (const name of Object.keys(propsA)) {
    if (name in propsB) continue
    const field = `${where}.${name}`
    if (request && requiredA.has(name)) found.breaking.push(`${field}: a required request field added`)
    else found.additive.push(`${field}: ${request ? 'an optional request field added' : 'a response field added'}`)
  }
}

// Other fields: `false` where they were allowed narrows a request.
function compareOtherFields(b: Json, a: Json, where: string, side: Side, found: Found): void {
  const request = side === 'request'
  if (!same(b.additionalProperties, a.additionalProperties)) {
    const [x, y] = [b.additionalProperties, a.additionalProperties]
    if (isObject(x) && isObject(y)) compareSchema(x, y, `${where}.*`, side, found)
    else if (y === false && x !== false) (request ? found.breaking : found.additive).push(`${where}: no other fields ${request ? 'accepted' : 'any more'}`)
    else found.additive.push(`${where}: other fields changed`)
  }
  if (b.items !== undefined || a.items !== undefined) compareSchema(b.items ?? {}, a.items ?? {}, `${where}[]`, side, found)
  if (b.propertyNames !== undefined || a.propertyNames !== undefined) compareSchema(b.propertyNames ?? {}, a.propertyNames ?? {}, `${where} (keys)`, side, found)
}

// Anything this has no rule for is recorded, never passed unseen.
function compareUnhandled(b: Json, a: Json, where: string, found: Found): void {
  const rest = (schema: Json) => Object.fromEntries(Object.entries(schema).filter(([key]) => !HANDLED.has(key)))
  if (!same(rest(b), rest(a))) found.additive.push(`${where}: changed`)
}

function compareVariant(b: Json, a: Json, where: string, side: Side, found: Found): void {
  compareValues(b, a, where, side, found)
  compareLimits(b, a, where, side, found)
  compareDefault(b, a, where, found)
  compareFields(b, a, where, side, found)
  compareOtherFields(b, a, where, side, found)
  compareUnhandled(b, a, where, found)
}

function compareOperation(key: string, b: ContractOperation, a: ContractOperation, found: Found): void {
  if (b.auth !== a.auth) {
    if (a.auth === 'none') found.additive.push(`${key}: auth loosened: needs none, was ${b.auth}`)
    else found.breaking.push(`${key}: auth tightened: needs ${a.auth}, was ${b.auth}`)
  }
  const [paramsB, paramsA] = [b.parameters ?? {}, a.parameters ?? {}]
  for (const [name, parameter] of Object.entries(paramsB)) {
    const after = paramsA[name]
    if (!after) {
      found.breaking.push(`${key}: ${name}: a parameter removed`)
      continue
    }
    if (!parameter.required && after.required) found.breaking.push(`${key}: ${name}: now required`)
    if (parameter.required && !after.required) found.additive.push(`${key}: ${name}: now optional`)
    compareSchema(parameter.schema, after.schema, `${key}: ${name}`, 'request', found)
  }
  for (const [name, parameter] of Object.entries(paramsA)) {
    if (name in paramsB) continue
    if (parameter.required) found.breaking.push(`${key}: ${name}: a required parameter added`)
    else found.additive.push(`${key}: ${name}: an optional parameter added`)
  }
  if (b.body && !a.body) found.breaking.push(`${key}: request body removed`)
  else if (!b.body && a.body) (a.body.required ? found.breaking : found.additive).push(`${key}: a ${a.body.required ? 'required' : 'optional'} request body added`)
  else if (b.body && a.body) {
    if (b.body.type !== a.body.type) found.breaking.push(`${key}: request body is now ${a.body.type}, was ${b.body.type}`)
    if (!b.body.required && a.body.required) found.breaking.push(`${key}: request body now required`)
    compareSchema(b.body.schema, a.body.schema, `${key}: request body`, 'request', found)
  }
  if (b.answer !== undefined && a.answer === undefined) found.breaking.push(`${key}: answer no longer described`)
  else if (b.answer === undefined && a.answer !== undefined) found.additive.push(`${key}: answer described`)
  else if (b.answer !== undefined) compareSchema(b.answer, a.answer, `${key}: answer`, 'response', found)
}

/**
 * What changed from `before` to `after`. Breaking: a route or method removed; a required request field or parameter
 * added, or an optional one made required; a request field's type narrowed (another type, tighter limits, fewer
 * values); a response field removed, made optional or its type changed; an enum value removed; auth tightened; a
 * security scheme removed or changed. Everything else that differs is additive, and is recorded too.
 */
export function contractChanges(before: ApiContract, after: ApiContract): ContractChanges {
  const found: Found = { breaking: [], additive: [] }
  for (const [name, scheme] of Object.entries(before.schemes)) {
    if (!(name in after.schemes)) found.breaking.push(`auth scheme ${name}: removed`)
    else if (!same(scheme, after.schemes[name])) found.breaking.push(`auth scheme ${name}: changed`)
  }
  for (const name of Object.keys(after.schemes)) if (!(name in before.schemes)) found.additive.push(`auth scheme ${name}: added`)
  for (const [key, operation] of Object.entries(before.operations)) {
    const now = after.operations[key]
    if (now) compareOperation(key, operation, now, found)
    else found.breaking.push(`${key}: removed`)
  }
  for (const key of Object.keys(after.operations)) if (!(key in before.operations)) found.additive.push(`${key}: added`)
  // A difference no rule names still shows (the safety net under the rules above).
  if (!found.breaking.length && !found.additive.length && !same({ ...before, notes: {} }, { ...after, notes: {} })) found.additive.push('the contract differs: run pnpm api:contract and read the diff')
  return { breaking: [...new Set(found.breaking)].sort(), additive: [...new Set(found.additive)].sort() }
}

/**
 * What to tell a developer, or null when nothing changed. Against the snapshot: a breaking change comes as /api/v2,
 * or, before SHADE's first release, goes into the snapshot deliberately with a note; an additive one is written by
 * `pnpm api:contract`. Against a `released` version's snapshot, no update makes a breaking change right.
 */
export function contractMessage(changes: ContractChanges, released?: string): string | null {
  if (!changes.breaking.length && !changes.additive.length) return null
  const list = (items: string[]) => items.map(item => `  - ${item}`).join('\n')
  if (released) {
    if (!changes.breaking.length) return null
    return `/api/v1 has breaking changes since SHADE ${released}:\n${list(changes.breaking)}\nA breaking change comes as /api/v2, beside v1 (decision 0004 point 15).`
  }
  if (changes.breaking.length) {
    return `/api/v1 has breaking changes against api-contract.json:\n${list(changes.breaking)}\n${changes.additive.length ? `and additive ones:\n${list(changes.additive)}\n` : ''}`
      + 'A breaking change comes as /api/v2, beside v1 (decision 0004 point 15). Before SHADE\'s first release only, take it into the snapshot deliberately: pnpm api:contract --breaking "<release note>", and add the note to the changelog.'
  }
  return `/api/v1 changed against api-contract.json (additive):\n${list(changes.additive)}\nRecord it: pnpm api:contract, so review sees it.`
}
