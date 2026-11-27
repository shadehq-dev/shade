import { rebuildSearchIndex, searchEntries, searchRebuildStatus } from '@shadestack/core/services'
import type { Ctx } from '../env.ts'

/** Building the search index again from Settings (decision 0008 point 12.4; `settings.update`, admins only, audited). */
export const rebuildStatus = async (c: Ctx) => c.json(await searchRebuildStatus(c.var.ctx))
export const rebuild = async (c: Ctx) => c.json(await rebuildSearchIndex(c.var.ctx))

/** The admin's search palette: the entries as they are being edited, of the collections the team member may read. */
export const entries = async (c: Ctx) => c.json(await searchEntries(c.var.ctx, { q: c.req.query('q') ?? '' }))
