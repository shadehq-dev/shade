import { MIN_ISLAND_SECRET, openServerIsland, renderServerIsland, reportRenderIssues, sealServerIslands, SERVER_ISLAND_PARAMETER, SERVER_ISLAND_TOKEN_LIMIT, toHtml, type RenderResult } from '@shadestack/render'
import { visitorProjection, type UserApi } from './visitor.ts'

/*
 * Deferred server islands for Next, Nuxt and SvelteKit (decision 0017), on the server, the same for the three: a static
 * page's islands sealed into their placeholders when it is built (`deferServerIslands`), and the site's own route
 * that renders one for the visitor asking (`answerServerIsland`, as a handler `serverIslandRoute`). Astro keeps its
 * own `server:defer`.
 */

/** Where a site keeps its island secret, the same at build time and on its server. */
export const ISLAND_SECRET_ENV = 'SHADE_ISLAND_SECRET'

/** The environment the islands read: the secret, and where the user API is (`SHADE_API_URL`, `SHADE_USER_URL`). */
export type IslandEnv = Readonly<Record<string, string | undefined>>

/** The site's island secret (`SHADE_ISLAND_SECRET`); throws when it is missing or shorter than 32 characters. */
export function islandSecret(env: IslandEnv): string {
  const secret = env[ISLAND_SECRET_ENV]
  if (!secret || secret.length < MIN_ISLAND_SECRET) throw new Error(`${ISLAND_SECRET_ENV} must be set to at least ${MIN_ISLAND_SECRET} characters, the same when building and serving, for deferred server islands`)
  return secret
}

/**
 * A page resolved with `serverIslands: 'defer'`, its server islands' payloads sealed into their placeholders with the
 * site's secret: render this one. Call it where the page's data is made, on the server (it may go through the
 * framework's page data from here: nobody can read or change what it carries).
 */
export function deferServerIslands(result: RenderResult, env: IslandEnv): Promise<RenderResult> {
  return sealServerIslands(result, islandSecret(env))
}

/** What the island route needs. */
export interface ServerIslandRouteOptions {
  secret: string
  /** Where the visitor's session is asked (decision 0011), with their cookie. */
  userApi: UserApi
  fetcher?: typeof fetch
}

const refused = (status: number, headers: Record<string, string> = {}): Response => new Response(null, { status, headers: { 'cache-control': 'private, no-store', ...headers } })

/**
 * The answer to `GET /shade-island?island=<sealed payload>`: the island's content for the visitor asking, as HTML.
 * Deny by default: GET only (405), never for another site (`Sec-Fetch-Site` other than `same-origin`: 403), a token
 * missing, too long, changed or sealed with another secret refused (400), all with an empty body. The visitor is the
 * user API's session for the request's cookie, projected to the fields the island reads; nobody without one. Never
 * cached. A render that fails answers 500 with an empty body, its reason only in the server's log.
 */
export async function answerServerIsland(request: Request, options: ServerIslandRouteOptions): Promise<Response> {
  if (request.method !== 'GET') return refused(405, { allow: 'GET' })
  const site = request.headers.get('sec-fetch-site')
  if (site !== null && site !== 'same-origin') return refused(403)
  const token = new URL(request.url).searchParams.get(SERVER_ISLAND_PARAMETER)
  if (!token || token.length > SERVER_ISLAND_TOKEN_LIMIT) return refused(400)
  try {
    const payload = await openServerIsland(token, options.secret)
    if (!payload) return refused(400)
    const visitor = await visitorProjection(options.userApi, request.headers.get('cookie') ?? '', payload.visitorFields, options.fetcher)
    const rendered = renderServerIsland(payload, { visitor })
    reportRenderIssues(rendered)
    return new Response(toHtml(rendered.nodes), {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' }
    })
  } catch (error) {
    console.error('[shade] server island:', error instanceof Error ? error.message : 'failed')
    return refused(500)
  }
}

/**
 * The island route as a handler, `(request) => Response`, reading `env` on each request: the secret
 * (`SHADE_ISLAND_SECRET`) and the user API (`SHADE_API_URL`, `SHADE_USER_URL`). Without them it answers 500 and logs why.
 */
export function serverIslandRoute(env: IslandEnv): (request: Request) => Promise<Response> {
  return async (request) => {
    let options: ServerIslandRouteOptions
    try {
      const api = env.SHADE_API_URL
      if (!api) throw new Error('SHADE_API_URL must be set for deferred server islands')
      options = { secret: islandSecret(env), userApi: { SHADE_API_URL: api, ...(env.SHADE_USER_URL ? { SHADE_USER_URL: env.SHADE_USER_URL } : {}) } }
    } catch (error) {
      console.error('[shade] server island:', error instanceof Error ? error.message : 'not set up')
      return refused(500)
    }
    return answerServerIsland(request, options)
  }
}
