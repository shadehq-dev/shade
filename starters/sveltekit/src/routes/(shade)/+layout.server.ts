import { headHtml } from '#lib/server/editor.ts'
import type { LayoutServerLoad } from './$types'

/** Pages made in SHADE (README: "Pages made in SHADE"): the site's styles and theme, read per request. */
export const load: LayoutServerLoad = async () => {
  return { head: await headHtml() }
}
