// @ts-check
/*
 * The forwarding a static site needs on a host whose `_redirects` cannot do it safely: one plain Web-API fetch
 * handler that the build copies, with its targets, into the host's own wrapper. On Cloudflare Pages it is `_worker.js`
 * (advanced mode), and `_routes.json` sends only these paths to it; on Netlify it is an Edge Function in
 * `.netlify/v1/edge-functions/` declared for only these paths. Every other request is a static file served without
 * it. What it does, as the site's Caddyfile:
 * - `/api/v1/account/*` to SHADE's account API, so the user's session cookie belongs to the site's domain;
 * - `/_server-islands/*` to the site's Node server (personal blocks), answered `private, no-store`.
 * With `SHADE_PROXY_SECRET` set on the host (its runtime environment, never in this file or the build), the user
 * API's requests carry it in `X-Shade-Proxy-Secret` with the visitor's address as the host saw it (Cloudflare's
 * `CF-Connecting-IP`, Netlify's `context.ip`) in `X-Shade-Client-Ip`, so SHADE counts per-visitor limits per visitor,
 * not per host address. Only the account API gets it; the site's Node server never does.
 * Plain Web APIs only, no imports: the file is copied into the build as it is (`staticHost`, `files.ts`).
 */

/**
 * @typedef {object} ForwardTargets
 * @property {string} [accountApiUrl] SHADE's account API (`ACCOUNT_API_URL`), e.g. `https://api.example.com`.
 * @property {string} [siteServerUrl] The site's Node server (`SITE_SERVER_URL`), e.g. `https://preview.example.com`.
 */

/**
 * @typedef {object} ForwardRoute
 * @property {string} prefix
 * @property {'accountApiUrl' | 'siteServerUrl'} target
 * @property {readonly string[]} methods
 * @property {number} maxBody Bytes a request body may have.
 * @property {string | null} cacheControl Set on every answer (`null`: the upstream's own, else `no-store`).
 */

/** @type {readonly ForwardRoute[]} */
export const FORWARD_ROUTES = [
  // Every route of the account API (decision 0004): forms, sign-in, accounts, plugins' user and public routes. 10 MB is
  // above the API's own default limit (1 MB, BODY_LIMIT_BYTES), which stays the one that answers.
  { prefix: '/api/v1/account/', target: 'accountApiUrl', methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'], maxBody: 10 * 1024 * 1024, cacheControl: null },
  // Astro asks for an island with GET, or POST when its props are large.
  { prefix: '/_server-islands/', target: 'siteServerUrl', methods: ['GET', 'HEAD', 'POST'], maxBody: 1024 * 1024, cacheControl: 'private, no-store' }
]

/** The site's security headers, as the Caddyfile's (neither host's `_headers` reaches a worker's or Edge Function's answers). */
export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains'
}

/** SHADE's headers for a visitor's address behind a static host (apps/api: http/client-ip.ts). */
export const PROXY_SECRET_HEADER = 'x-shade-proxy-secret'
export const PROXY_CLIENT_HEADER = 'x-shade-client-ip'

/**
 * Request headers never passed on: hop-by-hop headers, the site's Host (the upstream's own is used, as Caddy's
 * `header_up Host {upstream_hostport}`), the length (the body is streamed and counted), and whatever a visitor could
 * write to pose as a proxy (the forwarded headers and SHADE's proxy headers are set here from what the host saw).
 * The hosts' own headers (`cf-*`, `x-nf-*`) are dropped by prefix.
 */
const DROPPED = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'host', 'content-length', 'forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip', PROXY_SECRET_HEADER, PROXY_CLIENT_HEADER])
const HOST_HEADER = /^(cf-|x-nf-)/

/**
 * @param {number} status
 * @param {string} message
 * @param {Record<string, string>} [headers]
 */
function answer(status, message, headers = {}) {
  return new Response(message, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...SECURITY_HEADERS, ...headers } })
}

/**
 * The body as a stream that fails past `limit` bytes, whatever the request said its length was.
 * @param {ReadableStream<Uint8Array>} body
 * @param {number} limit
 */
function limited(body, limit) {
  let size = 0
  return body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      size += chunk.byteLength
      if (size > limit) controller.error(new Error('Request body too large'))
      else controller.enqueue(chunk)
    }
  }))
}

/**
 * @typedef {object} ForwardOptions
 * @property {typeof fetch} [fetch] For tests; the runtime's own by default.
 * @property {string} [proxySecret] `SHADE_PROXY_SECRET` from the host's runtime environment; empty: not sent.
 * @property {string | null} [clientIp] The visitor's address as the host saw it (Cloudflare's `CF-Connecting-IP`,
 *   Netlify's `context.ip`), never a header the visitor could write.
 */

/**
 * Forwards a request on one of the routes to its target, or returns null when it is not one of them.
 * @param {Request} request
 * @param {ForwardTargets} targets
 * @param {ForwardOptions} [options]
 * @returns {Promise<Response | null>}
 */
export async function forward(request, targets, options = {}) {
  const { fetch: fetchImpl = fetch, proxySecret = '', clientIp = null } = options
  const url = new URL(request.url)
  const route = FORWARD_ROUTES.find(item => url.pathname.startsWith(item.prefix))
  if (!route) return null
  const base = targets[route.target]
  if (!base) return answer(404, 'Not found')
  if (!route.methods.includes(request.method)) return answer(405, 'Method not allowed', { allow: route.methods.join(', ') })
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (declared > route.maxBody) return answer(413, 'Request body too large')

  const headers = new Headers()
  for (const [name, value] of request.headers) {
    if (!DROPPED.has(name) && !HOST_HEADER.test(name)) headers.append(name, value)
  }
  if (clientIp) headers.set('x-forwarded-for', clientIp)
  if (proxySecret && route.target === 'accountApiUrl') {
    headers.set(PROXY_SECRET_HEADER, proxySecret)
    if (clientIp) headers.set(PROXY_CLIENT_HEADER, clientIp)
  }
  headers.set('x-forwarded-host', url.host)
  headers.set('x-forwarded-proto', url.protocol.replace(':', ''))

  const hasBody = request.body !== null && request.method !== 'GET' && request.method !== 'HEAD'
  /** @type {RequestInit & { duplex?: 'half' }} */
  const init = { method: request.method, headers, redirect: 'manual', ...(hasBody && request.body ? { body: limited(request.body, route.maxBody), duplex: 'half' } : {}) }
  let upstream
  try {
    upstream = await fetchImpl(new URL(url.pathname + url.search, base), init)
  } catch (error) {
    if (error instanceof Error && /too large/.test(String(error.cause ?? error.message))) return answer(413, 'Request body too large')
    return answer(502, 'The service behind this address cannot be reached')
  }

  // Status, body and headers as they came, Set-Cookie included (each one); the cache rule and security headers added.
  const out = new Headers(upstream.headers)
  if (route.cacheControl) out.set('cache-control', route.cacheControl)
  else if (!out.has('cache-control')) out.set('cache-control', 'no-store')
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!out.has(name)) out.set(name, value)
  }
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: out })
}
