import { PREVIEW_MESSAGES, previewHeaders, previewPolicyFromEnv } from '@shadestack/client/preview'
import { readRebuildRequest } from '@shadestack/client/rebuild'

/*
 * The preview route and the revalidate route of a Next.js site (decision 0017), with the contract SHADE's own site
 * keeps: `@shadestack/client/preview` and `@shadestack/client/rebuild`. Next's own modules are loaded only when a
 * request needs them, so the package stays importable wherever `ShadeTree` is, by their files' names (Next has no
 * `exports` map), so plain Node loads them too.
 */

/**
 * The preview route's proxy (`proxy.ts`, `middleware.ts` before Next.js 16), for `/preview` only (its `matcher`):
 * 400 without a token; else the request goes on to the page with a fresh nonce in its Content-Security-Policy, which
 * Next puts on its own scripts, and the page's answer carries that policy (the site's, with only the admin allowed to
 * frame it), never cached, indexed or sent on as a referrer. The page reads the nonce with `shadePreviewNonce()` for
 * its own `<style>` blocks. No policy in development, where Next's own scripts need `eval`, as SHADE's Astro site.
 */
export async function shadePreviewProxy(request: Request, env: Record<string, string | undefined> = process.env): Promise<Response> {
  if (!new URL(request.url).searchParams.get('token')) {
    return new Response(PREVIEW_MESSAGES.missing, { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8', ...previewHeaders() } })
  }
  const { NextResponse } = await import('next/server.js')
  if (env.NODE_ENV === 'development') return withHeaders(NextResponse.next(), previewHeaders())
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))))
  const policy = previewPolicyFromEnv(env, { scripts: [`'nonce-${nonce}'`], styles: [`'nonce-${nonce}'`] })
  const headers = new Headers(request.headers)
  headers.set('x-nonce', nonce)
  headers.set('content-security-policy', policy)
  return withHeaders(NextResponse.next({ request: { headers } }), { ...previewHeaders(), 'content-security-policy': policy })
}

function withHeaders<Answer extends Response>(response: Answer, headers: Record<string, string>): Answer {
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value)
  return response
}

/** The preview's nonce (`shadePreviewProxy`), for the page's own `<style nonce>` blocks: the theme, the site's styles. */
export async function shadePreviewNonce(): Promise<string | undefined> {
  const { headers } = await import('next/headers.js')
  return (await headers()).get('x-nonce') ?? undefined
}

/**
 * The revalidate route, a route handler for SHADE's build hook: `export const POST = revalidateRoute()` in
 * `app/shade-rebuild/route.ts`. It takes only `SHADE_REBUILD_TOKEN` (in the address, `?token=…`, or as a bearer
 * token; 401 otherwise, and always while it is not set) and then revalidates every page of the site, since a build
 * hook says nothing of what changed: the next visit renders each again with the content SHADE gives now.
 */
export function revalidateRoute(env: Record<string, string | undefined> = process.env): (request: Request) => Promise<Response> {
  return async (request) => {
    const refused = await readRebuildRequest(request, env.SHADE_REBUILD_TOKEN)
    if (refused) return refused
    const { revalidatePath } = await import('next/cache.js')
    revalidatePath('/', 'layout')
    return Response.json({ revalidated: true }, { headers: { 'cache-control': 'no-store' } })
  }
}
