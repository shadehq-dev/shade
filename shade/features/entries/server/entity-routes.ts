import type { ServiceContext } from '../../../kernel/context.ts'
import type { EntityDeclaration } from '../../../kernel/entities/index.ts'
import { createEntityRecord, deleteEntityRecord, getEntityRecord, listEntityRecords, patchEntityRecord, registeredEntities } from './entities.ts'

/*
 * The generated routes of the registered record entities (RS5b): `GET /api/<module>/<entity>` (list), `POST` (create),
 * `GET`/`PATCH`/`DELETE /api/<module>/<entity>/:id` (get, patch, delete), or the path the declaration names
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

/** The path of one entity's collection route, under `/api`: the declaration's `routes.path` or `<module>/<entity>`. */
export function entityPathOf(entity: EntityDeclaration): string {
  return (entity.routes?.path ?? `${entity.module}/${entity.name}`).replace(/^\/+/, '').replace(/\/+$/, '')
}

/** The generated routes of every registered record entity, in registration order. */
export function entityRoutes(): EntityRoute[] {
  return registeredEntities().flatMap((entity): EntityRoute[] => {
    const base = entityPathOf(entity)
    const module = entity.module
    const name = entity.name
    return [
      { method: 'GET', path: `/${base}`, run: (ctx, request) => listEntityRecords(ctx, module, name, request.query) },
      { method: 'POST', path: `/${base}`, run: (ctx, request) => createEntityRecord(ctx, module, name, request.body) },
      { method: 'GET', path: `/${base}/:id`, run: (ctx, request) => getEntityRecord(ctx, module, name, request.params.id ?? '') },
      { method: 'PATCH', path: `/${base}/:id`, run: (ctx, request) => patchEntityRecord(ctx, module, name, request.params.id ?? '', request.body) },
      { method: 'DELETE', path: `/${base}/:id`, run: async (ctx, request) => {
        await deleteEntityRecord(ctx, module, name, request.params.id ?? '')
        return null
      } }
    ]
  })
}
