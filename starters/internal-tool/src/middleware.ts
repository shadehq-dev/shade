import { defineMiddleware } from 'astro:middleware'
import { TOOL_PASSWORD } from 'astro:env/server'
import { holdsPassword } from './lib/stock.ts'

/**
 * The tool is the team's, never public: every request needs `TOOL_PASSWORD` (HTTP Basic, any user name). Without one
 * set the tool answers nobody, except under `astro dev`. Put it behind HTTPS: Basic sends the password with every
 * request.
 */
export const onRequest = defineMiddleware(async (context, next) => {
  if (!TOOL_PASSWORD) {
    if (import.meta.env.DEV) return next()
    return new Response('Set TOOL_PASSWORD to open the tool.', { status: 503 })
  }
  if (!holdsPassword(context.request.headers.get('authorization'), TOOL_PASSWORD)) {
    return new Response('Sign in with the tool’s password.', { status: 401, headers: { 'www-authenticate': 'Basic realm="Stock", charset="UTF-8"' } })
  }
  return next()
})
