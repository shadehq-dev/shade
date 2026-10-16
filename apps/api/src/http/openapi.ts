import { Hono } from 'hono'
import * as z from 'zod'
import type { Config } from '../config'
import { dataRoutes } from '../routes/data'
import { contentRoutes } from '../routes/content'
import { visitorRoutes } from '../routes/visitor'
import type { AppEnv } from './env'
import type { DescribedRoute } from './router'

/*
 * The OpenAPI document of the versioned API (decision 0039), built from the routes' own descriptions (`doc(...)` in
 * routes/content.ts and routes/visitor.ts) and the Zod schemas the controllers parse with (Zod's own JSON Schema
 * export). Responses are described in words for now; their shapes are in `@shadecms/shade/schema`.
 */

type JsonSchema = Record<string, unknown>

/** JSON Schema of what a client sends (the schema's input side); parts JSON Schema cannot express become `{}`. */
function schemaOf(schema: z.ZodType): JsonSchema {
  const { $schema: _, ...json } = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as JsonSchema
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
  const security = route.auth === 'readToken' ? [{ readToken: [] }] : route.auth === 'dataToken' ? [{ dataToken: [] }] : route.auth === 'visitorSession' ? [{ visitorSession: [] }] : []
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
      '2XX': { description: 'Done; JSON unless said otherwise' },
      '4XX': { description: 'Refused: `{ error: { code, message, issues? } }` (VALIDATION, UNAUTHORIZED, FORBIDDEN, NOT_FOUND, CONFLICT, RATE_LIMITED)' }
    }
  }
}

/** The document for these described routes. */
export function buildOpenApi(described: readonly DescribedRoute[]): JsonSchema {
  const paths: Record<string, Record<string, JsonSchema>> = {}
  for (const route of described) {
    const path = route.path.replace(/:(\w+)/g, '{$1}')
    paths[path] = { ...paths[path], [route.method.toLowerCase()]: operationOf(route) }
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'SHADE API',
      version: '1',
      description: 'The content API (for sites and other frontends, with a read token) and the visitor API (for browsers on the site). Breaking changes come as /api/v2.'
    },
    tags: [
      { name: 'Content', description: 'Read published content. Needs an API token with read scope: `Authorization: Bearer <token>`.' },
      { name: 'Visitor', description: 'Called by visitors\' browsers on the site; CORS allows the site\'s origin.' },
      { name: 'Data', description: 'Manage collections from other systems (decision 0041). Needs a data token: `Authorization: Bearer <token>`; it reaches only the collections it was given, read or write.' }
    ],
    paths,
    components: {
      securitySchemes: {
        readToken: { type: 'http', scheme: 'bearer', description: 'An API token with read or build scope (Settings → API tokens). Reporting builds needs build scope.' },
        dataToken: { type: 'http', scheme: 'bearer', description: 'A data token with its collections (Settings → API tokens).' },
        visitorSession: { type: 'apiKey', in: 'cookie', name: 'shade_visitor.session_token', description: 'A signed-in visitor\'s session (decision 0016).' }
      }
    }
  }
}

let cached: JsonSchema | null = null

/**
 * The whole v1 document, whichever role this process serves: the route files are run once against a scratch app to
 * collect their descriptions.
 */
export function apiDocument(config: Config): JsonSchema {
  if (cached) return cached
  const described: DescribedRoute[] = []
  const scratch = new Hono<AppEnv>()
  contentRoutes(scratch, config, described)
  visitorRoutes(scratch, config, described)
  dataRoutes(scratch, config, described)
  cached = buildOpenApi(described)
  return cached
}
