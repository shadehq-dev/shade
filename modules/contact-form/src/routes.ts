import { parseInput } from '@shadecms/shade/core'
import type { ModuleRoute } from '@shadecms/shade/modules'
import { ListSubmissionsQuery, MarkReadInput, SubmitInput } from './schema'
import { countUnread, listSubmissions, markRead, submit } from './service'

/**
 * Thin: parse, call the service, return.
 * `public` routes are served at /api/visitor/contact-form/* (public role), the rest at
 * /api/modules/contact-form/* (admin role).
 */
export const routes: ModuleRoute[] = [
  {
    // POST /api/visitor/contact-form/submit — posted by the static site's form (cross-origin, CORS for the site).
    method: 'POST',
    path: '/submit',
    auth: 'public',
    rateLimit: { limit: 5, windowMs: 10 * 60_000, key: 'ip' },
    handler: (ctx, request) => submit(ctx, parseInput(SubmitInput, request.body), { ip: request.ip })
  },
  {
    method: 'GET',
    path: '/submissions',
    handler: (ctx, request) => listSubmissions(ctx, parseInput(ListSubmissionsQuery, request.query))
  },
  {
    method: 'PATCH',
    path: '/submissions/:id',
    handler: (ctx, request) => markRead(ctx, request.params.id ?? '', parseInput(MarkReadInput, request.body))
  },
  {
    method: 'GET',
    path: '/submissions/unread-count',
    handler: ctx => countUnread(ctx)
  }
]
