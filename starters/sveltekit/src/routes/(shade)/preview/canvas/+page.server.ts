import { error } from '@sveltejs/kit'
import { ShadeApiError } from '@shadestack/sveltekit'
import { adminOrigin, renderPage, site } from '#lib/server/editor.ts'
import type { PageServerLoad } from './$types'

/**
 * The visual editor's canvas (`/preview/canvas?token=…`): the page's draft with every element marked, inside the
 * admin's frame, without its header and footer. The canvas then takes the editor's unsaved tree and has
 * `/preview/canvas/render` render it. Its headers come from src/hooks.server.ts. Part of "Pages made in SHADE" (README).
 */
export const load: PageServerLoad = async ({ url }) => {
  const token = url.searchParams.get('token')
  if (!token) error(400, 'Missing preview token')
  try {
    const page = await site().canvas(token)
    const { result } = await renderPage(page, { edit: true })
    return { result, adminOrigin: adminOrigin() }
  } catch (failure) {
    if (failure instanceof ShadeApiError && (failure.status === 401 || failure.status === 404)) error(failure.status, 'This link has expired. Open the page in the editor again.')
    throw failure
  }
}
