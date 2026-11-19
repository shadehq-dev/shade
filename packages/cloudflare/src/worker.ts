import { forward, SECURITY_HEADERS, type ForwardTargets } from '@shadestack/client/forward'

/*
 * `@shadestack/cloudflare`: a SHADE site's static build on Cloudflare Workers with static assets (decision 0017, plan
 * FK1). The build is plain files the assets binding serves. Its personal parts (server islands) are rendered on the
 * instance, never here: the pages ask the site's Node server at its own address under SHADE's (`SHADE_ISLAND_URL` when
 * building), so no visitor's sign-in cookie or personal data reaches Cloudflare (decision 0018).
 *
 * `wrangler.jsonc` (the template beside this package) runs this Worker first for `/api/v1/account/*` only: off by
 * default (404), so forms, sign-in and accounts go from the browser to the instance directly. With `ACCOUNT_API_URL`
 * set, forwarded to SHADE's public role on the site's own domain (`@shadestack/client/forward`), with
 * `SHADE_PROXY_SECRET` and the visitor's `CF-Connecting-IP`: the site owner's choice, which sends personal data through
 * Cloudflare. Everything else is the static files. Settings are read from the Worker's environment on each request.
 */

/** The Worker's environment: the assets binding, `vars` and secrets from `wrangler.jsonc` and the dashboard. */
export interface ShadeWorkerEnv {
  ASSETS: { fetch: (request: Request) => Promise<Response> }
  /** Switches the forwarding of `/api/v1/account/*` on: SHADE's public role, as an http(s) address. Unset: off. */
  ACCOUNT_API_URL?: string
  /** Sent to the account API with the visitor's address when forwarding (a secret, the same as SHADE's). */
  SHADE_PROXY_SECRET?: string
}

/** The forwarding's targets: the account API's origin, or none (off). Throws for a value that is not an http(s) address. */
export function forwardTargets(env: Pick<ShadeWorkerEnv, 'ACCOUNT_API_URL'>): ForwardTargets {
  const value = env.ACCOUNT_API_URL?.trim()
  if (!value) return {}
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(`ACCOUNT_API_URL is not an address: ${value}`)
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error(`ACCOUNT_API_URL must be an http(s) address: ${value}`)
  return { accountApiUrl: url.origin }
}

/** One request: the account API (forwarded, or 404 while forwarding is off), or a static file. */
export async function handle(request: Request, env: ShadeWorkerEnv): Promise<Response> {
  let targets: ForwardTargets
  try {
    targets = forwardTargets(env)
  } catch (error) {
    console.error('[shade] forwarding:', error instanceof Error ? error.message : 'not set up')
    // `_headers` doesn't reach the Worker's own answers: the site's security headers go on here.
    return new Response(null, { status: 500, headers: { 'cache-control': 'no-store', ...SECURITY_HEADERS } })
  }
  const options = { proxySecret: env.SHADE_PROXY_SECRET ?? '', clientIp: request.headers.get('cf-connecting-ip') }
  return (await forward(request, targets, options)) ?? env.ASSETS.fetch(request)
}

export default { fetch: handle }
