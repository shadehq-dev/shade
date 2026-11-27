import type { SiteSettings } from '@shadestack/core/schema'

/**
 * The site's address for "View site", read once for the whole admin (the top bar and the phone menu): every role may
 * read it, and one that may not, or an address that isn't http(s), gives no link.
 */
export function useSiteLink() {
  const { data } = useFetch<Pick<SiteSettings, 'siteUrl'>>('/api/settings/public', { key: 'site-link', headers: BACKGROUND_REQUEST, server: false, lazy: true })
  return computed(() => siteLink(data.value?.siteUrl))
}
