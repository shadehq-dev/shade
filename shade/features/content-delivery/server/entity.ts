import { defineEntity, validateEntities, type EntityField } from '../../../kernel/entities/index.ts'
import { moduleData } from '../../../kernel/data/module-data.ts'
import { recordService, registerEntityService } from '../../entries/server/entities.ts'
import { PURGE_DRIVERS, PURGE_FRONTS } from '../shared/purge-targets.ts'
import { purgeTargets } from './purge-targets.sql.ts'

/*
 * The purge targets as a record entity (RS5i, gap G10): declared on the existing hand-written table — no column
 * changes, so `pnpm db:generate` writes nothing — and served by the generated record service at their own path
 * `/api/purge-targets`, where the generated form edits one (PATCH): name, fronts, driver, and the driver's settings.
 * The token stays sealed (`token_sealed` is no field: the service neither lists nor returns it, and a patch leaves
 * it alone), as do the purge state (`pending`, `last_purge_*`). Adding a target keeps its own route (the token is
 * sealed on create, which the generated service does not do), as do test, clear and remove.
 *
 * The verbs all map to the screen's permission `settings.update` (admin-only, never a token).
 */

export const purgeTargetsEntity = defineEntity({
  name: 'purge-targets',
  module: 'delivery',
  label: { singular: 'Purge target', plural: 'Purge targets' },
  behaviour: 'record',
  fields: [
    { kind: 'text', name: 'name', label: 'Name', required: true, maxLength: 120 },
    { kind: 'select', name: 'fronts', label: 'In front of', options: PURGE_FRONTS.map(value => ({ label: value, value })) },
    { kind: 'select', name: 'driver', label: 'Driver', options: PURGE_DRIVERS.map(value => ({ label: value, value })) },
    { kind: 'text', name: 'cdnId', label: 'CDN id', maxLength: 200 },
    { kind: 'url', name: 'url', label: 'Webhook address', maxLength: 2000 }
  ] as unknown as EntityField[],
  permissions: { read: 'settings.update', create: 'settings.update', update: 'settings.update', delete: 'settings.update' },
  routes: { path: 'purge-targets', verbs: ['read', 'update', 'delete'] }
})

validateEntities([purgeTargetsEntity])

registerEntityService(purgeTargetsEntity, recordService(purgeTargetsEntity, { table: purgeTargets, data: moduleData('delivery') }))
