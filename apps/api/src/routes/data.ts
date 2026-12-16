import { CreateEntryInput, EntryListQuery, PublishEntryInput, SaveEntryInput } from '@shadestack/core/schema'
import type { Hono } from 'hono'
import type { Config } from '../config.ts'
import * as collections from '../http/controllers/collections.ts'
import type { AppEnv } from '../http/env.ts'
import { withToken } from '../http/middleware/auth.ts'
import { defaultBodyLimit } from '../http/middleware/body-limit.ts'
import { doc, routes, type DescribedRoute } from '../http/router.ts'

/**
 * The data API for other systems (decision 0010, admin role): collections managed with a data token, which reaches
 * only the collections it was given (`read` or `write`) and acts as its owner, with the same services, checks and
 * audit as the admin screens. No cookies are read. Part of the versioned API (decision 0003).
 */
export function dataRoutes(app: Hono<AppEnv>, config: Config, document?: DescribedRoute[]): void {
  routes(app, { prefix: '/api/v1/data', middleware: [defaultBodyLimit(config), withToken('data')], ...(document ? { document: { routes: document, tag: 'Data', auth: 'dataToken' } } : {}) })
    .get('/collections/:slug', doc({ summary: 'Entries of a collection, drafts included', query: EntryListQuery }), collections.index)
    .post('/collections/:slug', doc({ summary: 'Creates an entry (write)', body: CreateEntryInput }), collections.store)
    .get('/collections/:slug/:id', doc({ summary: 'One entry with its latest version' }), collections.show)
    .put('/collections/:slug/:id', doc({ summary: 'Saves an entry (write)', body: SaveEntryInput }), collections.update)
    .patch('/collections/:slug/:id', doc({ summary: 'Patches an entry: only the fields sent change (write)', body: SaveEntryInput }), collections.patch)
    .delete('/collections/:slug/:id', doc({ summary: 'Deletes an entry (write)' }), collections.destroy)
    .post('/collections/:slug/:id/publish', doc({ summary: 'Publishes an entry (write)', body: PublishEntryInput }), collections.publish)
    .post('/collections/:slug/:id/unpublish', doc({ summary: 'Unpublishes an entry (write)' }), collections.unpublish)
}
