import { readRebuildRequest } from '@shadestack/client/rebuild'
import { defineEventHandler, toWebRequest } from 'h3'
import { useStorage } from 'nitropack/runtime'

/*
 * The rebuild route the module adds (`POST /shade-rebuild`): SHADE's build hook after a publish. It takes only
 * `SHADE_REBUILD_TOKEN` (`readRebuildRequest`), read on each request, and then clears what Nitro cached of the site's
 * pages: the route rules' cached answers (`cache`, `swr`, `isr` on Nitro's own storage) and the cached handlers
 * (`defineCachedEventHandler`, such as the site's page route), so the next visit reads SHADE again. Prerendered pages
 * are files: they need a new build (the host's deploy hook).
 */
const CACHED = ['nitro:routes', 'nitro:handlers']

export default defineEventHandler(async (event) => {
  const refused = await readRebuildRequest(toWebRequest(event), process.env.SHADE_REBUILD_TOKEN)
  if (refused) return refused
  const cache = useStorage('cache')
  let cleared = 0
  for (const base of CACHED) {
    for (const key of await cache.getKeys(base)) {
      await cache.removeItem(key)
      cleared++
    }
  }
  return Response.json({ cleared }, { headers: { 'cache-control': 'no-store' } })
})
