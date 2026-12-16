import type { ServiceContext } from '../../../../kernel/context.ts'
import { measureModules, type ModuleSchedules } from '../../../../kernel/modules/fault-boundary.ts'
import { assertCan } from '../../../../kernel/permissions.ts'
import type { ModuleHealth } from '../shared/health.ts'
import { db } from './data.ts'

/**
 * Every module's health (`packages.read`, as the modules' is), in the order the modules are registered, for the Modules
 * page: what the kernel's fault boundary measures (decision 0003 point 20.6). `schedules` are core's and the modules'
 * schedules as the worker runs them, for the ones tagged with a part.
 */
export async function listModuleHealth(ctx: ServiceContext, schedules: ModuleSchedules, now = new Date()): Promise<ModuleHealth[]> {
  assertCan(ctx.actor, 'packages.read')
  return measureModules(db(ctx), ctx.cache, schedules, now)
}
