import { shade } from '#lib/shade.ts'
import type { PageServerLoad } from './$types'

/**
 * The home page, written by hand: the site's name and languages from SHADE's settings. With the visual editor
 * (README: "Pages made in SHADE"), delete this route (`src/routes/(site)/+page.*`) so the editor's home page shows
 * at `/`.
 */
export const load: PageServerLoad = async () => {
  const site = await shade().site()
  const { siteName, languages } = site.settings
  return { siteName, locale: site.locale, languages: [languages.default, ...languages.others] }
}
