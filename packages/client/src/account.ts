import { ShadeApiError } from '@shadestack/core/sdk'
import type { ApiErrorBody } from '@shadestack/core/schema'

/*
 * Calling a plugin's public and account routes from the visitor's browser (decision 0011): `/api/v1/account/<plugin>/<path>`,
 * with the visitor's session cookie. The frontend reaches them on its own domain (the proxy sends
 * `/api/v1/account/*` to SHADE), so the cookie stays first-party; a `baseUrl` is for an API on another origin.
 */

export interface AccountCallOptions {
  /** `GET` by default. */
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** Sent as JSON. */
  body?: unknown
  /** Added to the address; repeated keys from a list. */
  query?: Record<string, string | number | boolean | readonly (string | number | boolean)[] | undefined>
  /** For routes that need one (`idempotent`): the same key for every retry of one action. */
  idempotencyKey?: string
  /** Where SHADE's account API is: the frontend's own origin (`''`, the default) or SHADE's address. */
  baseUrl?: string
  /** Custom fetch (tests, a server forwarding the visitor's cookie). Defaults to the global fetch. */
  fetch?: typeof fetch
  /** Extra headers (a server forwarding the visitor's `cookie` and `origin`). */
  headers?: Record<string, string>
  signal?: AbortSignal
}

/**
 * Calls a plugin's public or account route and returns its JSON answer: `callAccountRoute('wishlist', '/items')`. Sends the
 * visitor's cookies (`credentials: 'include'`); throws `ShadeApiError` for any answer that is not 2xx (401 when the
 * visitor is not signed in or has not confirmed their address), and for a 2xx answer that is not JSON (code
 * `INTERNAL`). An answer without a body is `null`.
 */
export async function callAccountRoute<T = unknown>(plugin: string, path: string, options: AccountCallOptions = {}): Promise<T> {
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(plugin)) throw new TypeError(`"${plugin}" is not a plugin name`)
  // A `..` step (also as `%2e%2e`) would leave the plugin's routes once the browser resolves the address; so would a
  // backslash (also as `%5c`), which browsers read as `/` (`/items\..\..\auth`).
  if (!path.startsWith('/') || /[?#\\]|%5c/i.test(path) || path.split('/').some(segment => /^(\.|%2e){1,2}$/i.test(segment))) {
    throw new TypeError(`The route "${path}" must start with / and stay within the plugin's routes (query in \`query\`)`)
  }
  const base = (options.baseUrl ?? '').replace(/\/+$/, '')
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value === undefined) continue
    for (const item of Array.isArray(value) ? value : [value]) search.append(key, String(item))
  }
  const address = `${base}/api/v1/account/${plugin}${path}${search.size ? `?${search}` : ''}`
  const headers: Record<string, string> = { accept: 'application/json', ...options.headers }
  if (options.body !== undefined) headers['content-type'] = 'application/json'
  if (options.idempotencyKey) headers['idempotency-key'] = options.idempotencyKey
  const response = await (options.fetch ?? globalThis.fetch)(address, {
    method: options.method ?? 'GET',
    headers,
    credentials: 'include',
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    ...(options.signal ? { signal: options.signal } : {})
  })
  if (!response.ok) {
    const error = (await response.json().catch(() => null) as Partial<ApiErrorBody> | null)?.error
    throw new ShadeApiError(response.status, error?.message ?? `${response.status} ${response.statusText} for ${plugin}${path}`, error?.code, error?.issues, error?.key)
  }
  const text = await response.text()
  if (!text) return null as T
  try {
    return JSON.parse(text) as T
  } catch {
    // A proxy or host that answers the route with a page of its own.
    throw new ShadeApiError(response.status, `${plugin}${path} did not answer JSON`, 'INTERNAL')
  }
}
