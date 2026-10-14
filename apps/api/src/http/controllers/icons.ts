import { icons as lucide } from '@iconify-json/lucide'
import type { Ctx } from '../env'

/*
 * The icons the admin screens show (routes/web.ts, admin role). Nuxt Icon asks its server endpoint
 * (`localApiEndpoint` in apps/admin/nuxt.config.ts) for the icons it has not bundled: `/_nuxt_icon/lucide.json?icons=a,b`.
 * They come from the installed Lucide set, never from the Iconify API (no outside services, CLAUDE.md). Editors can
 * name any Lucide icon (the Features block), so the whole set is available, not only the icons in the code.
 */

const NAME = /^[a-z0-9-]{1,80}$/

export function lucideIcons(c: Ctx) {
  if (c.req.param('collection') !== 'lucide.json') return c.notFound()
  const names = (c.req.query('icons') ?? '').split(',').filter(name => NAME.test(name)).slice(0, 200)
  const icons: Record<string, unknown> = {}
  const aliases: Record<string, unknown> = {}
  for (const name of names) {
    const icon = lucide.icons[name]
    if (icon) {
      icons[name] = icon
      continue
    }
    const alias = lucide.aliases?.[name]
    if (!alias) continue
    aliases[name] = alias
    const parent = lucide.icons[alias.parent]
    if (parent) icons[alias.parent] = parent
  }
  c.header('cache-control', 'public, max-age=604800')
  return c.json({
    prefix: lucide.prefix,
    icons,
    ...(Object.keys(aliases).length ? { aliases } : {}),
    width: lucide.width,
    height: lucide.height,
    lastModified: lucide.lastModified
  })
}
