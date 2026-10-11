import {
  createPage,
  createPreviewLink,
  deletePage,
  getPage,
  getPageVersion,
  listPages,
  listPageVersions,
  publishPage,
  restorePageVersion,
  saveDraft,
  unpublishPage,
  updatePageMeta
} from '@shadecms/shade/core'
import {
  CreatePageInput,
  Id,
  ListQuery,
  PageListQuery,
  PublishInput,
  RestoreVersionInput,
  SaveDraftInput,
  UpdatePageMetaInput
} from '@shadecms/shade/schema'
import { Hono } from 'hono'
import * as z from 'zod'
import type { AppEnv } from '../../http/env'
import { body, param, query } from '../../http/input'

const Locale = z.object({ locale: z.string().max(10).optional() })
const PreviewBody = z.object({ versionId: Id.optional(), locale: z.string().max(10).optional() })

/** /api/pages */
export const pageRoutes = new Hono<AppEnv>()
  .get('/', async c => c.json(await listPages(c.var.ctx, query(c, PageListQuery))))
  .post('/', async c => c.json(await createPage(c.var.ctx, await body(c, CreatePageInput)), 201))
  .get('/:id', async c => c.json(await getPage(c.var.ctx, param(c, 'id'))))
  .patch('/:id', async c => c.json(await updatePageMeta(c.var.ctx, param(c, 'id'), await body(c, UpdatePageMetaInput))))
  .delete('/:id', async (c) => {
    await deletePage(c.var.ctx, param(c, 'id'))
    return c.body(null, 204)
  })
  /** Saves a new version. 409 when `baseVersionId` is stale (someone else saved in between). */
  .put('/:id/draft', async c => c.json(await saveDraft(c.var.ctx, param(c, 'id'), await body(c, SaveDraftInput))))
  .post('/:id/publish', async c => c.json(await publishPage(c.var.ctx, param(c, 'id'), await body(c, PublishInput))))
  .post('/:id/unpublish', async c => c.json(await unpublishPage(c.var.ctx, param(c, 'id'))))
  /** `{ token, url, expiresAt }` — a 10-minute link to the draft on the site's /preview route. */
  .post('/:id/preview', async (c) => {
    const { versionId, locale } = await body(c, PreviewBody)
    return c.json(await createPreviewLink(c.var.ctx, param(c, 'id'), versionId, c.var.runtime.config.APP_SECRET, locale))
  })
  .get('/:id/versions', async c => c.json(await listPageVersions(c.var.ctx, param(c, 'id'), query(c, ListQuery))))
  .get('/:id/versions/:versionId', async c => c.json(await getPageVersion(c.var.ctx, param(c, 'id'), param(c, 'versionId'), query(c, Locale))))
  /** Copies the version into a new latest version. 409 when `baseVersionId` is stale. */
  .post('/:id/versions/:versionId/restore', async c => c.json(await restorePageVersion(
    c.var.ctx,
    param(c, 'id'),
    param(c, 'versionId'),
    await body(c, RestoreVersionInput)
  )))
