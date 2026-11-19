import { MIN_ISLAND_SECRET, openServerIsland, renderServerIsland, reportRenderIssues, sealServerIslands, SERVER_ISLAND_PARAMETER, SERVER_ISLAND_TOKEN_LIMIT, toHtml, type RenderResult } from '@shadestack/render'
import { visitorProjection, type AccountApi } from './visitor.ts'

/*
 * Deferred server islands for Next, Nuxt and SvelteKit (decision 0017), on the server, the same for the three: a static
 * page's islands sealed into their placeholders when it is built (`deferServerIslands`), and the site's own route
 * that renders one for the visitor asking (`answerServerIsland`, as a handler `serverIslandRoute`). Astro keeps its
 * own `server:defer`.
 */

/** Where a site keeps its island secret, the same at build time and on its server. */
export const ISLAND_SECRET_ENV = 'SHADE_ISLAND_SECRET'

/** The environment the islands read: the secret, and where the account API is (`SHADE_API_URL`, `SHADE_ACCOUNT_URL`). */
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
  accountApi: AccountApi
  /**
   * The site's origin, when the route runs at another address of the same site than the pages (a static host's site
   * at `www.example.com`, the route on the instance at `islands.api.example.com`, plan FK1): its requests are answered
   * with CORS and credentials. Unset: same-origin requests only.
   */
  siteOrigin?: string | undefined
  fetcher?: typeof fetch
}

/** The route's own options: `siteOrigin` as `ServerIslandRouteOptions`'s. */
export interface ServerIslandRouteSettings {
  siteOrigin?: string | undefined
}

const refused = (status: number, headers: Record<string, string> = {}): Response => new Response(null, { status, headers: { 'cache-control': 'private, no-store', ...headers } })

/**
 * The CORS headers for a request from the site's own origin at another address of the same site (`siteOrigin`), or
 * null when the request is not one: `Sec-Fetch-Site: same-site` and exactly that `Origin`.
 */
function siteCors(request: Request, siteOrigin: string | undefined): Record<string, string> | null {
  if (!siteOrigin || request.headers.get('sec-fetch-site') !== 'same-site' || request.headers.get('origin') !== siteOrigin) return null
  return { 'access-control-allow-origin': siteOrigin, 'access-control-allow-credentials': 'true', 'vary': 'origin' }
}

/**
 * The answer to `GET /shade-island?island=<sealed payload>`: the island's content for the visitor asking, as HTML.
 * Deny by default: GET only (405), never for another site (`Sec-Fetch-Site` other than `same-origin`: 403; with
 * `siteOrigin`, also `same-site` from exactly that origin, answered with CORS and credentials), a token
 * missing, too long, changed or sealed with another secret refused (400), all with an empty body. The visitor is the
 * account API's session for the request's cookie, projected to the fields the island reads; nobody without one. Never
 * cached. A render that fails answers 500 with an empty body, its reason only in the server's log.
 */
export async function answerServerIsland(request: Request, options: ServerIslandRouteOptions): Promise<Response> {
  if (request.method !== 'GET') return refused(405, { allow: 'GET' })
  const cors = siteCors(request, options.siteOrigin)
  const site = request.headers.get('sec-fetch-site')
  if (site !== null && site !== 'same-origin' && !cors) return refused(403)
  const token = new URL(request.url).searchParams.get(SERVER_ISLAND_PARAMETER)
  if (!token || token.length > SERVER_ISLAND_TOKEN_LIMIT) return refused(400, cors ?? {})
  try {
    const payload = await openServerIsland(token, options.secret)
    if (!payload) return refused(400, cors ?? {})
    const visitor = await visitorProjection(options.accountApi, request.headers.get('cookie') ?? '', payload.visitorFields, options.fetcher)
    const rendered = renderServerIsland(payload, { visitor })
    reportRenderIssues(rendered)
    return new Response(toHtml(rendered.nodes), {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', ...cors }
    })
  } catch (error) {
    console.error('[shade] server island:', error instanceof Error ? error.message : 'failed')
    return refused(500, cors ?? {})
  }
}

/**
 * The island route as a handler, `(request) => Response`, reading `env` on each request: the secret
 * (`SHADE_ISLAND_SECRET`) and the account API (`SHADE_API_URL`, `SHADE_ACCOUNT_URL`). Without them it answers 500 and logs why.
 * `settings.siteOrigin`: as `ServerIslandRouteOptions`'s.
 */
export function serverIslandRoute(env: IslandEnv, settings: ServerIslandRouteSettings = {}): (request: Request) => Promise<Response> {
  return async (request) => {
    let options: ServerIslandRouteOptions
    try {
      const api = env.SHADE_API_URL
      if (!api) throw new Error('SHADE_API_URL must be set for deferred server islands')
      options = { secret: islandSecret(env), accountApi: { SHADE_API_URL: api, ...(env.SHADE_ACCOUNT_URL ? { SHADE_ACCOUNT_URL: env.SHADE_ACCOUNT_URL } : {}) }, siteOrigin: settings.siteOrigin }
    } catch (error) {
      console.error('[shade] server island:', error instanceof Error ? error.message : 'not set up')
      return refused(500)
    }
    return answerServerIsland(request, options)
  }
}
