import { error } from '@sveltejs/kit'
import { readPreview } from '@shadestack/sveltekit'
import { pageData, renderPage, site } from '#lib/server/editor.ts'
import type { PageServerLoad } from './$types'

/**
 * The editor's Preview: a page's saved draft at `/preview?token=…` (a signed token of ten minutes, checked by SHADE).
 * Its headers and policy come from `shadePreviewHandle` (src/hooks.server.ts). Part of "Pages made in SHADE" (README).
 */
export const load: PageServerLoad = async ({ url }) => {
  const preview = await readPreview(site(), url.searchParams.get('token'))
  if (!('page' in preview)) error(preview.status, preview.message)
  const { result } = await renderPage(preview.page)
  return pageData(preview.page, result)
}
