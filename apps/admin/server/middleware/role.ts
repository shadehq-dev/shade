import { useShade } from '../app/instance'

/**
 * The `public` role serves visitors only: the visitor API and the health check. Admin screens, the editors' API
 * and uploads answer 404 there.
 */
export default defineEventHandler((event) => {
  if (useShade().config.serveAdmin) return
  const path = event.path.split('?')[0] ?? ''
  if (path === '/health' || path.startsWith('/api/visitor/')) return
  throw createError({ statusCode: 404, statusMessage: 'Not found' })
})
