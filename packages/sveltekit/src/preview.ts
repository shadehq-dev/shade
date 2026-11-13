import { headOf, scriptHashes, styleHashes } from '@shadestack/client/content-security'
import { previewHeaders, previewPolicyFromEnv } from '@shadestack/client/preview'

/*
 * The preview route of a SvelteKit site (decision 0017), with the contract SHADE's own site keeps
 * (`@shadestack/client/preview`): the route's `load` reads the draft (`readPreview`), and this handle gives the
 * answer its headers and Content-Security-Policy.
 */

/** A nonce or hash source SvelteKit put in its own policy (`kit.csp`) for what it wrote itself. */
const KIT_SOURCE = /^'(?:nonce|sha256|sha384|sha512)-[A-Za-z0-9+/_=-]+'$/

/** The nonce and hash sources of a directive in SvelteKit's policy. */
function kitSources(policy: string | null, directive: string): string[] {
  const found = policy?.split(';').map(part => part.trim().split(/\s+/)).find(([name]) => name === directive)
  return (found?.slice(1) ?? []).filter(source => KIT_SOURCE.test(source))
}

/** Whether SvelteKit matched the preview route (`src/routes/preview`, in a route group or not): under any base path. */
const isPreviewRoute = (id: string | null) => id?.replace(/\/\([^)]*\)/g, '') === '/preview'

/** Where the docs show how to set `kit.csp`, scripts in `<svelte:head>` included (Dimitri, 13 November 2026). */
const KIT_CSP_DOCS = 'How to set it, and what it means for scripts in <svelte:head>: https://docs.shadehq.dev/developers/frameworks#sveltekit-content-security-policy'

/**
 * The handle for `src/hooks.server.ts` (`export const handle = shadePreviewHandle(env, dev)`, with
 * `$env/dynamic/private` and `$app/environment`'s `dev`, or in `sequence`): the preview route (`src/routes/preview`) and its data are answered never cached,
 * indexed or sent on as a referrer; the page, outside development (whose own scripts the policy would block), with the
 * site's Content-Security-Policy, only the admin allowed to frame it. The page's own scripts and styles are those
 * SvelteKit marked in its own policy (`kit.csp`, which the site sets: SvelteKit puts a nonce or hash on its own script
 * only then) and those in the `<head>`, by hash; a script or style in the rendered body never applies. Every other
 * request goes through as SvelteKit answers it.
 */
export function shadePreviewHandle(env: Record<string, string | undefined>, dev = false) {
  return async <Event extends { route: { id: string | null } }>({ event, resolve }: { event: Event, resolve: (event: Event) => Response | Promise<Response> }): Promise<Response> => {
    const response = await resolve(event)
    if (!isPreviewRoute(event.route.id)) return response
    const headers = new Headers(response.headers)
    for (const [name, value] of Object.entries(previewHeaders())) headers.set(name, value)
    if (dev || !headers.get('content-type')?.includes('text/html')) return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
    const html = await response.text()
    const kit = headers.get('content-security-policy')
    const kitScripts = kitSources(kit, 'script-src')
    if (!kitScripts.length) throw new Error(`The preview needs kit.csp: SvelteKit marks its own script with a nonce or hash only when kit.csp (mode 'auto', with a script-src) is set in svelte.config.js. ${KIT_CSP_DOCS}`)
    const head = headOf(html)
    headers.set('content-security-policy', previewPolicyFromEnv(env, {
      scripts: [...kitScripts, ...scriptHashes(head)],
      styles: [...kitSources(kit, 'style-src'), ...styleHashes(head)]
    }))
    return new Response(html, { status: response.status, statusText: response.statusText, headers })
  }
}
