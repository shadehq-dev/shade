import type { APIRoute } from 'astro'
import { SHADE_REBUILD_TOKEN } from 'astro:env/server'
import { readRebuildRequest } from '@shadestack/client/rebuild'
import { forgetReads } from '../lib/shade.ts'

/**
 * The rebuild route (decision 0017 point 4): SHADE's build hook posts here after a publish, with the site's token in
 * the address (`/shade-rebuild?token=…`). Pages render per request, so rebuilding is forgetting the kept reads: the next
 * visitor gets the new content. 401 for a wrong or missing token, and for every request while the site has none; 405
 * for anything but a POST.
 */
export const ALL: APIRoute = async ({ request }) => {
  const refused = await readRebuildRequest(request, SHADE_REBUILD_TOKEN)
  if (refused) return refused
  forgetReads()
  return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
}
