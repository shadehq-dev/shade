import { cookiesOf } from '../../../../shade/test/testing/team-auth.ts'

/*
 * Requests in the API's tests: what `api.request`, or a test's own wrapper of it (one that adds the origin and a
 * client address), takes. For tests only.
 */

/** What sends a request: the app's `request`, or a test's own wrapper of it. */
export type Send = (path: string, init: { method?: string, headers?: Record<string, string>, body?: string }) => Response | Promise<Response>

/** The header a JSON body goes with. */
export const JSON_HEADERS = { 'content-type': 'application/json' }

/** The cookies a response set, as the value of a request's `cookie` header (what {@link cookiesOf} gives, as text). */
export const cookieOf = (response: Response): string => cookiesOf(response.headers).get('cookie')!

/** POST `body` as JSON (a string is sent as it is, for input that is not JSON) with `headers` on top of the content type. */
export function postJson(api: { request: Send }, path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return Promise.resolve(api.request(path, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { ...JSON_HEADERS, ...headers } }))
}
