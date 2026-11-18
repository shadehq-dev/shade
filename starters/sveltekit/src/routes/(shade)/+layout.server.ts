import { pageHead } from '#lib/server/editor.ts'
import type { LayoutServerLoad } from './$types'

/**
 * Pages made in SHADE (README: "Pages made in SHADE"): the site's styles and theme, read per request, and the mode the
 * page starts in, for `hooks.server.ts` to write on `<html>`.
 */
export const load: LayoutServerLoad = async ({ locals }) => {
  const { html, mode } = await pageHead()
  locals.shadeMode = mode
  return { head: html }
}
