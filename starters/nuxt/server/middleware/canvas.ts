import { canvasHeaders } from '@shadestack/client/canvas'

/**
 * The visual editor's canvas page (`/preview/canvas`): never cached, indexed or sent on as a referrer, and only the
 * admin may frame it. Part of "Pages made in SHADE" (README).
 */
export default defineEventHandler((event) => {
  if (getRequestURL(event).pathname.replace(/\/+$/, '') !== '/preview/canvas') return
  for (const [name, value] of Object.entries(canvasHeaders(adminOrigin()))) setResponseHeader(event, name, value)
})
