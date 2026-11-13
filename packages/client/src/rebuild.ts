/*
 * A frontend's rebuild route: the address SHADE's build hook calls after a publish (decision 0017 point 4: a POST
 * with no body, the secret in the address, never following a redirect, within 10 seconds). The route takes only the
 * token the site was given (`SHADE_REBUILD_TOKEN`), as SHADE's own site runner does, and then does what its framework
 * does for new content (Next.js revalidates, Nuxt clears its cache). The token is server-only: never logged, never in
 * a page or the browser's bundle. Web Crypto only, so it runs wherever the framework's server does.
 */

const encoder = new TextEncoder()

/**
 * Whether the given token is the expected one, compared in constant time: as SHA-256 digests, every byte looked at,
 * so neither where they differ nor a token's length tells anything. False while the site has no token.
 */
export async function rebuildTokenMatches(given: string | null | undefined, expected: string | undefined): Promise<boolean> {
  if (!expected || typeof given !== 'string') return false
  const digest = async (text: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)))
  const [a, b] = await Promise.all([digest(given), digest(expected)])
  let difference = 0
  for (let index = 0; index < a.length; index++) difference |= a[index]! ^ b[index]!
  return difference === 0
}

/**
 * Reads the rebuild route's request (a Web `Request`): a POST with the token in the address (`?token=…`, as a build
 * hook carries it) or as `Authorization: Bearer …`. Gives null when it may rebuild, else the response to answer with:
 * 405, or 401 for a wrong or missing token and for every request while `expected` is empty.
 */
export async function readRebuildRequest(request: Request, expected: string | undefined): Promise<Response | null> {
  const headers = { 'cache-control': 'no-store' }
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { ...headers, allow: 'POST' } })
  const given = new URL(request.url).searchParams.get('token') ?? request.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
  return (await rebuildTokenMatches(given, expected)) ? null : new Response(null, { status: 401, headers })
}
