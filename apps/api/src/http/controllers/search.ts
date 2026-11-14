import { rebuildSearchIndex, searchRebuildStatus } from '@shadestack/core/services'
import type { Ctx } from '../env.ts'

/** Building the search index again from Settings (decision 0005 point 12.4; `settings.update`, admins only, audited). */
export const rebuildStatus = async (c: Ctx) => c.json(await searchRebuildStatus(c.var.ctx))
export const rebuild = async (c: Ctx) => c.json(await rebuildSearchIndex(c.var.ctx))
