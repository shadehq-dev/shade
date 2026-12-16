import { entityActionsOf } from '@shadestack/core/entities'
import { registerModulePermissions } from '@shadestack/core/permissions'
import { moduleData, recordService, registerEntityService } from '@shadestack/core/services'

import { widgetsEntity, widgetsTable } from '../../test/testing/entities.ts'

/*
 * The record entity of core's tests, registered for the browser tests' servers (SHADE_TEST_ENTITIES=1, set by
 * e2e/server.ts): `test-entities.widgets` — the entity of shade/test/kernel/entities/records.test.ts — with its
 * generated service, routes (including RS5e's descriptor) and permission actions, served like a module's own entity.
 * Its table is made by the test server's seed (e2e/server.ts). Test only: no instance runs with the flag set.
 *
 * The actions are declared as a module's permissions (owner kind "module", on unless switched off), not registered
 * as a package's (`registerActions`), which the module switch would refuse as off: `test-entities` is no installed
 * module. Admin holds every declared action by default.
 */
export function registerTestEntities(): void {
  registerModulePermissions([{
    module: 'test-entities',
    namespaces: ['test-entities'],
    actions: entityActionsOf([widgetsEntity]) as never
  }])
  registerEntityService(widgetsEntity, recordService(widgetsEntity, { table: widgetsTable, handle: moduleData('test-entities').db }))
}
