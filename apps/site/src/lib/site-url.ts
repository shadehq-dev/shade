/**
 * The site's address comes from two places: `SITE_URL` (Astro's `site`, for asset and island URLs) and the CMS's
 * Site URL setting (canonical links, sitemap, robots, `hreflang`). When they differ, search engines get one address
 * and visitors the other. Returns the warning to log, or null when they agree (or `SITE_URL` is not set).
 */
export function siteUrlMismatch(configured: string | undefined, setting: string): string | null {
  if (!configured) return null
  const normalize = (value: string) => {
    try {
      const url = new URL(value)
      return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
    } catch {
      return value.replace(/\/+$/, '')
    }
  }
  if (normalize(configured) === normalize(setting)) return null
  return `SITE_URL (${configured}) differs from the Site URL in the CMS settings (${setting}): canonical links, the sitemap and hreflang use the setting. Make them the same.`
}
