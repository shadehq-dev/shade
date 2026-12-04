import { isInstalledModuleOn, routeAuthKind, type ShadeModule } from '@shadestack/core/installed'
import { Hono } from 'hono'
import * as z from 'zod'
import type { Config } from '../config.ts'
import { dataRoutes } from '../routes/data.ts'
import { contentRoutes } from '../routes/content.ts'
import { accountRoutes } from '../routes/account.ts'
import type { AppEnv } from './env.ts'
import type { DescribedRoute } from './router.ts'

/*
 * The OpenAPI document of the versioned API (decision 0003), built from the routes' own descriptions (`doc(...)` in
 * routes/content.ts and routes/account.ts) and the Zod schemas the controllers parse with (Zod's own JSON Schema
 * export), plus the public and user routes of the modules that are on (decision 0009), from their manifests. Responses are
 * described in words for now; their shapes are in `@shadestack/core/schema`.
 */

type JsonSchema = Record<string, unknown>

/** JSON Schema of what a client sends (the schema's input side); parts JSON Schema cannot express become `{}`. */
function schemaOf(schema: z.ZodType): JsonSchema {
  const { $schema: _, ...json } = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as JsonSchema
  return json
}

/** JSON Schema of what a route answers (the schema's output side, which SHADE checks every answer against). */
function answerSchemaOf(schema: z.ZodType): JsonSchema {
  const { $schema: _, ...json } = z.toJSONSchema(schema, { io: 'output', unrepresentable: 'any' }) as JsonSchema
  return json
}

const optional = (schema: z.ZodType) => schema.safeParse(undefined).success

function operationOf(route: DescribedRoute): JsonSchema {
  const { doc } = route
  const pathParameters = [...route.path.matchAll(/:(\w+)/g)].map(([, name]) => ({ name, in: 'path', required: true, schema: { type: 'string' } }))
  const queryParameters = Object.entries(doc.query?.shape ?? {}).map(([name, field]) => ({
    name,
    in: 'query',
    required: !optional(field as z.ZodType),
    schema: schemaOf(field as z.ZodType)
  }))
  const security = route.auth === 'readToken' ? [{ readToken: [] }] : route.auth === 'dataToken' ? [{ dataToken: [] }] : route.auth === 'accountSession' ? [{ accountSession: [] }] : []
  return {
    summary: doc.summary,
    ...(doc.description ? { description: doc.description } : {}),
    tags: [route.tag],
    ...(pathParameters.length || queryParameters.length ? { parameters: [...pathParameters, ...queryParameters] } : {}),
    ...(doc.body || doc.bodyType
      ? { requestBody: { required: true, content: { [doc.bodyType ?? 'application/json']: { schema: doc.body ? schemaOf(doc.body) : {} } } } }
      : {}),
    security,
    responses: {
      '2XX': doc.answer
        ? { description: 'Done', content: { 'application/json': { schema: answerSchemaOf(doc.answer) } } }
        : { description: 'Done; JSON unless said otherwise' },
      '4XX': { description: 'Refused: `{ error: { code, message, issues? } }` (VALIDATION, UNAUTHORIZED, FORBIDDEN, NOT_FOUND, CONFLICT, RATE_LIMITED)' },
      '500': { description: 'Failed in a way SHADE did not expect: `{ error: { code: INTERNAL, message } }`; recorded in its error log' },
      '503': {
        description: 'Not now: `{ error: { code: UNAVAILABLE, message } }` while starting, in maintenance mode, without Redis, too busy, or while an outside service it needs is failing. Try again after `Retry-After`',
        headers: { 'Retry-After': { description: 'Seconds to wait before trying again', schema: { type: 'integer' } } }
      }
    }
  }
}

/**
 * The public and user routes of the modules loaded at start that are on (decision 0009), under
 * `/api/v1/account/<module>`: public routes open to anyone, user routes under the `accountSession` scheme. Untrusted modules' routes stay out.
 */
export function moduleRoutesDescribed(plugins: readonly ShadeModule[]): DescribedRoute[] {
  const described: DescribedRoute[] = []
  for (const plugin of plugins) {
    if (plugin.sandbox || !isInstalledModuleOn(plugin.name)) continue
    for (const route of plugin.server?.routes ?? []) {
      const auth = routeAuthKind(route)
      if (auth !== 'public' && auth !== 'account') continue
      described.push({
        method: route.method,
        path: `/api/v1/account/${plugin.name}${route.path}`,
        tag: moduleTag(plugin.name),
        auth: auth === 'account' ? 'accountSession' : 'none',
        doc: { summary: `${route.method} ${route.path}`, ...route.doc, ...(route.answer ? { answer: route.answer } : {}) }
      })
    }
  }
  return described
}

const moduleTag = (name: string) => `InstalledModule: ${name}`

/** The document for these described routes; `plugins` give the tags of their routes. */
export function buildOpenApi(described: readonly DescribedRoute[], plugins: readonly ShadeModule[] = []): JsonSchema {
  const paths: Record<string, Record<string, JsonSchema>> = {}
  for (const route of described) {
    const path = route.path.replace(/:(\w+)/g, '{$1}')
    paths[path] = { ...paths[path], [route.method.toLowerCase()]: operationOf(route) }
  }
  const tagged = new Set(described.map(route => route.tag))
  return {
    openapi: '3.1.0',
    info: {
      title: 'SHADE API',
      version: '1',
      description: 'The content API (for sites and other frontends, with a read token) and the account API (for browsers on the site). Breaking changes come as /api/v2.'
    },
    tags: [
      { name: 'Content', description: 'Read published content. Needs a read token: `Authorization: Bearer <token>`.' },
      { name: 'Account', description: 'Called by visitors\' browsers on the site; CORS allows the site\'s origin.' },
      { name: 'Data', description: 'Manage collections from other systems (decision 0016). Needs a data token: `Authorization: Bearer <token>`; it reaches only the collections it was given, read or write.' },
      // A module's routes, under its name: called by visitors' browsers like the User routes (decision 0009).
      ...plugins.filter(plugin => tagged.has(moduleTag(plugin.name))).map(plugin => ({
        name: moduleTag(plugin.name),
        description: `${plugin.description} Routes under \`accountSession\` need a signed-in user; a request that changes something must come from the site's origin.`
      }))
    ],
    paths,
    components: {
      securitySchemes: {
        readToken: { type: 'http', scheme: 'bearer', description: 'An API token with read or build scope (Settings → API tokens). Reporting builds needs build scope.' },
        dataToken: { type: 'http', scheme: 'bearer', description: 'A data token with its collections (Settings → API tokens).' },
        accountSession: { type: 'apiKey', in: 'cookie', name: 'shade_account.session_token', description: 'A user\'s session (decision 0010).' }
      }
    }
  }
}

const COLLECTION_LIST = '/api/v1/content/collections/{slug}'
const COLLECTION_ENTRY = '/api/v1/content/collections/{slug}/{idOrSlug}'

/**
 * The document as a read token gets it (KA17, decision 0003 point 16): the content API's collection reads answer the
 * published entry of each public collection the token may read (`publicCollectionSchemas`), told apart by
 * `collection`, so a frontend's types can be written from it (`shade-types`). A copy: the document without a token,
 * which shows no instance's content model, is kept as it is.
 */
export function withCollections(document: JsonSchema, collections: readonly { slug: string, entry: z.ZodObject }[]): JsonSchema {
  const [first, ...rest] = collections.map(collection => collection.entry)
  if (!first) return document
  const entry = rest.length ? z.discriminatedUnion('collection', [first, ...rest]) : first
  const list = z.object({ items: z.array(entry), total: z.number().int(), page: z.number().int(), perPage: z.number().int() })
  const paths = document.paths as Record<string, Record<string, JsonSchema>>
  const answering = (path: string, schema: z.ZodType) => {
    const operation = paths[path]!.get!
    const responses = { ...operation.responses as JsonSchema, '2XX': { description: 'Done', content: { 'application/json': { schema: answerSchemaOf(schema) } } } }
    return { ...paths[path], get: { ...operation, responses } }
  }
  return { ...document, paths: { ...paths, [COLLECTION_LIST]: answering(COLLECTION_LIST, list), [COLLECTION_ENTRY]: answering(COLLECTION_ENTRY, entry) } }
}

let cached: DescribedRoute[] | null = null
/** The last document, and what it was built for: the modules loaded and which of them are described (on, not untrusted). */
let lastDocument: { plugins: readonly ShadeModule[], described: string, document: JsonSchema } | null = null

/**
 * The whole v1 document, whichever role this process serves: the route files are run once against a scratch app to
 * collect their descriptions. The modules' routes are added to it, and the result is kept until the modules or the
 * ones that are on change, so switching a module on or off shows and every other call is cheap.
 */
export function apiDocument(config: Config, plugins: readonly ShadeModule[] = []): JsonSchema {
  if (!cached) {
    const described: DescribedRoute[] = []
    const scratch = new Hono<AppEnv>()
    contentRoutes(scratch, config, described)
    accountRoutes(scratch, config, described)
    dataRoutes(scratch, config, described)
    cached = described
  }
  const described = plugins.filter(plugin => !plugin.sandbox && isInstalledModuleOn(plugin.name)).map(plugin => `${plugin.name}@${plugin.version}`).join(',')
  if (lastDocument?.plugins !== plugins || lastDocument.described !== described) {
    lastDocument = { plugins, described, document: buildOpenApi([...cached, ...moduleRoutesDescribed(plugins)], plugins) }
  }
  return lastDocument.document
}
