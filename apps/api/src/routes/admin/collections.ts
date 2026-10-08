import {
  createEntry,
  deleteEntry,
  getEntry,
  getEntryVersion,
  getSingleton,
  listEntries,
  listEntryVersions,
  publishEntry,
  restoreEntryVersion,
  saveEntry,
  unpublishEntry
} from '@shadecms/shade/core'
import { CreateEntryInput, EntryListQuery, Id, ListQuery, PublishEntryInput, SaveEntryInput } from '@shadecms/shade/schema'
import { Hono } from 'hono'
import * as z from 'zod'
import type { AppEnv } from '../../http/env'
import { body, param, query } from '../../http/input'

const RestoreBody = z.object({ baseVersionId: Id.nullable() })
const Depth = z.object({ depth: z.coerce.number().int().min(0).max(2).default(0) })

/**
 * /api/collections/:slug — generic entry API for every collection (permissions `collections.<slug>.*`).
 * Singletons use `/api/collections/:slug/singleton` (id `1` in the other routes).
 */
export const collectionRoutes = new Hono<AppEnv>()
  .get('/:slug', async c => c.json(await listEntries(c.var.ctx, param(c, 'slug'), query(c, EntryListQuery))))
  .post('/:slug', async c => c.json(await createEntry(c.var.ctx, param(c, 'slug'), await body(c, CreateEntryInput)), 201))
  .get('/:slug/singleton', async c => c.json(await getSingleton(c.var.ctx, param(c, 'slug'))))
  .get('/:slug/:id', async c => c.json(await getEntry(c.var.ctx, param(c, 'slug'), param(c, 'id'), query(c, Depth))))
  /** Saves the working copy and a snapshot. 409 when `baseVersionId` is stale. */
  .put('/:slug/:id', async c => c.json(await saveEntry(c.var.ctx, param(c, 'slug'), param(c, 'id'), await body(c, SaveEntryInput))))
  .delete('/:slug/:id', async (c) => {
    await deleteEntry(c.var.ctx, param(c, 'slug'), param(c, 'id'))
    return c.body(null, 204)
  })
  .post('/:slug/:id/publish', async c => c.json(await publishEntry(c.var.ctx, param(c, 'slug'), param(c, 'id'), await body(c, PublishEntryInput))))
  .post('/:slug/:id/unpublish', async c => c.json(await unpublishEntry(c.var.ctx, param(c, 'slug'), param(c, 'id'))))
  .get('/:slug/:id/versions', async c => c.json(await listEntryVersions(c.var.ctx, param(c, 'slug'), param(c, 'id'), query(c, ListQuery))))
  .get('/:slug/:id/versions/:versionId', async c => c.json(await getEntryVersion(
    c.var.ctx,
    param(c, 'slug'),
    param(c, 'id'),
    param(c, 'versionId')
  )))
  .post('/:slug/:id/versions/:versionId/restore', async c => c.json(await restoreEntryVersion(
    c.var.ctx,
    param(c, 'slug'),
    param(c, 'id'),
    param(c, 'versionId'),
    await body(c, RestoreBody)
  )))
