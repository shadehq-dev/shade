/**
 * The site's address is the Site URL setting in the CMS: the one place for it (decision 0049). Astro's `site` (asset
 * and island URLs, `import.meta.env.SITE`) is taken from there at build, so it can never differ from the canonical
 * links and the sitemap, which use the same setting.
 */
export async function fetchSiteAddress(apiUrl: string, token: string | undefined, fetchFn: typeof fetch = fetch): Promise<string> {
  const response = await fetchFn(`${apiUrl.replace(/\/+$/, '')}/api/v1/content/site`, { headers: token ? { authorization: `Bearer ${token}` } : {} })
  if (!response.ok) throw new Error(`The CMS answered ${response.status} for the site's address (${apiUrl}); check SHADE_API_URL and SHADE_API_TOKEN`)
  const site = await response.json() as { settings: { siteUrl: string } }
  return site.settings.siteUrl
}
