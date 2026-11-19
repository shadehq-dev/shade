import { ShadeApiError } from '@shadestack/core/sdk'
import type { ApiErrorBody, LinkView } from '@shadestack/core/schema'

/*
 * A frontend's own page for SHADE's signed links (decision 0055 point 7.8): a link to confirm, cancel or move
 * something lands on `<links page>?owner=…&purpose=…&token=…` when the frontend declares its links page (Settings, Other
 * frontends). The page reads the link from its address (`linkFromAddress`), asks what it shows (`peekLink`) and, when the
 * person presses its button, uses it (`redeemLink`, with the option chosen). Both answer a `LinkView`: data to render
 * as the page likes (a title, paragraphs, and while `status` is `open` one button after an optional choice). The token
 * goes in a POST body, never in the API's address, and no cookie is sent: the token is the permission.
 */

export type { LinkView }

/** A link as its address carries it. */
export interface LinkFields {
  owner: string
  purpose: string
  token: string
}

export interface LinkCallOptions {
  /** Where SHADE's account API is: the frontend's own origin (`''`, the default) or SHADE's address. */
  baseUrl?: string
  /** Custom fetch (tests, a server). Defaults to the global fetch. */
  fetch?: typeof fetch
  signal?: AbortSignal
}

/** The link in a page's address (`location.href`), or null when the address holds none. */
export function linkFromAddress(address: string | URL): LinkFields | null {
  const params = new URL(address, 'http://localhost').searchParams
  const [owner, purpose, token] = [params.get('owner'), params.get('purpose'), params.get('token')]
  return owner && purpose && token ? { owner, purpose, token } : null
}

async function post(path: 'peek' | 'redeem', body: LinkFields & { choice?: string }, options: LinkCallOptions): Promise<LinkView> {
  const base = (options.baseUrl ?? '').replace(/\/+$/, '')
  const response = await (options.fetch ?? globalThis.fetch)(`${base}/api/v1/account/links/${path}`, {
    method: 'POST',
    headers: { 'accept': 'application/json', 'content-type': 'application/json' },
    credentials: 'omit',
    // The page's address holds the token: it is not sent on as a referrer.
    referrerPolicy: 'no-referrer',
    body: JSON.stringify(body),
    ...(options.signal ? { signal: options.signal } : {})
  })
  if (!response.ok) {
    const error = (await response.json().catch(() => null) as Partial<ApiErrorBody> | null)?.error
    throw new ShadeApiError(response.status, error?.message ?? `${response.status} ${response.statusText} for links/${path}`, error?.code, error?.issues, error?.key)
  }
  return await response.json() as LinkView
}

/** What a link shows, without using it: `status` `open` (with its `action`), `closed` or `invalid`. */
export const peekLink = (link: LinkFields, options: LinkCallOptions = {}) => post('peek', { owner: link.owner, purpose: link.purpose, token: link.token }, options)

/** Uses a link (the person pressed its button), with `choice` when its action asks for one; answers what it shows then. */
export const redeemLink = (link: LinkFields, choice?: string, options: LinkCallOptions = {}) =>
  post('redeem', { owner: link.owner, purpose: link.purpose, token: link.token, ...(choice !== undefined ? { choice } : {}) }, options)
