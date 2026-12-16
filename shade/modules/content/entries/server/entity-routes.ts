import type { ServiceContext } from '../../../../kernel/context.ts'
import { createEntityRecord, deleteEntityRecord, descriptorEntityRecord, entityPathOf, getEntityRecord, listEntityRecords, patchEntityRecord, registeredEntities } from './entities.ts'

/*
 * The generated routes of the registered record entities (RS5b): `GET /api/<module>/<entity>` (list), `POST` (create),
 * `GET`/`PATCH`/`DELETE /api/<module>/<entity>/:id` (get, patch, delete), `GET …/descriptor` (RS5e: the descriptor the
 * generated admin views build from), or the path the declaration names
 * (`routes.path`, relative to `/api`, so an existing entity keeps its own path). The API mounts them from the
 * registry (`apps/api/src/routes/api.ts`); hand-written routes stay the module's escape hatch beside them.
 */

/** What a generated route's handler takes besides the context: the request as the API hands it over. */
export interface EntityRequest {
  params: Record<string, string>
  query: Record<string, string | string[] | undefined>
  body: unknown
}

/** One generated route, ready for the API to mount. */
export interface EntityRoute {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  /** The path under `/api`, `/:id` marking the one-record routes. */
  path: string
  run: (ctx: ServiceContext, request: EntityRequest) => Promise<unknown>
}

/** The generated routes of every registered record entity, in registration order. */
export function entityRoutes(): EntityRoute[] {
  return registeredEntities().flatMap((entity): EntityRoute[] => {
    const base = entityPathOf(entity)
    const module = entity.module
    const name = entity.name
    // RS5i: `routes.verbs` names the routes to serve; the default is all of them.
    const verbs = new Set(entity.routes?.verbs ?? ['read', 'create', 'update', 'delete'])
    const routes: EntityRoute[] = []
    if (verbs.has('read')) {
      routes.push(
        { method: 'GET', path: `/${base}`, run: (ctx, request) => listEntityRecords(ctx, module, name, request.query) },
        // RS5e: the descriptor the generated admin views build themselves from, before `/:id` takes the path.
        { method: 'GET', path: `/${base}/descriptor`, run: ctx => descriptorEntityRecord(ctx, module, name) },
        { method: 'GET', path: `/${base}/:id`, run: (ctx, request) => getEntityRecord(ctx, module, name, request.params.id ?? '') }
      )
    }
    if (verbs.has('create')) routes.push({ method: 'POST', path: `/${base}`, run: (ctx, request) => createEntityRecord(ctx, module, name, request.body) })
    if (verbs.has('update')) routes.push({ method: 'PATCH', path: `/${base}/:id`, run: (ctx, request) => patchEntityRecord(ctx, module, name, request.params.id ?? '', request.body) })
    if (verbs.has('delete')) {
      routes.push({
        method: 'DELETE', path: `/${base}/:id`, run: async (ctx, request) => {
          await deleteEntityRecord(ctx, module, name, request.params.id ?? '')
          return null
        } }
      )
    }
    return routes
  })
}
