import { cropMedia, deleteMedia, getMedia, getMediaUsage, listMedia, replaceMedia, updateMedia, uploadMedia, validation } from '@shadecms/shade/core'
import { CropMediaInput, MAX_UPLOAD_BYTES, MediaListQuery, UpdateMediaInput } from '@shadecms/shade/schema'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { AppEnv } from '../../http/env'
import { body, param, query } from '../../http/input'

/** Several files per request are allowed; the service still checks each file's size. */
const UPLOAD_REQUEST_LIMIT = MAX_UPLOAD_BYTES * 10

/** /api/media */
export const mediaRoutes = new Hono<AppEnv>()
  .get('/', async c => c.json(await listMedia(c.var.ctx, query(c, MediaListQuery))))
  /**
   * Multipart upload: one or more parts named `file`. Responds with the created Media items.
   * The service does the real validation (sniffed type, size).
   */
  .post('/', bodyLimit({ maxSize: UPLOAD_REQUEST_LIMIT, onError: () => { throw validation('Upload too large') } }), async (c) => {
    const form = await c.req.parseBody({ all: true })
    const parts = ([] as unknown[]).concat(form.file ?? []).filter((part): part is File => part instanceof File)
    if (!parts.length) throw validation('No file received (expected multipart field "file")')

    const created = []
    for (const file of parts) {
      created.push(await uploadMedia(c.var.ctx, {
        filename: file.name,
        claimedMime: file.type,
        data: new Uint8Array(await file.arrayBuffer())
      }))
    }
    return c.json(created, 201)
  })
  .get('/:id', async c => c.json(await getMedia(c.var.ctx, param(c, 'id'))))
  .patch('/:id', async c => c.json(await updateMedia(c.var.ctx, param(c, 'id'), await body(c, UpdateMediaInput))))
  /** 409 when the item is still used by a page, an entry (navigation, footer, posts…) or the settings. */
  .delete('/:id', async (c) => {
    await deleteMedia(c.var.ctx, param(c, 'id'))
    return c.body(null, 204)
  })
  .get('/:id/usage', async c => c.json(await getMediaUsage(c.var.ctx, param(c, 'id'))))
  .post('/:id/crop', async c => c.json(await cropMedia(c.var.ctx, param(c, 'id'), await body(c, CropMediaInput))))
  /** Multipart with one part named `file`: replaces the item's file in place (same kind: image or PDF). */
  .post('/:id/replace', bodyLimit({ maxSize: MAX_UPLOAD_BYTES + 64 * 1024, onError: () => { throw validation('Upload too large') } }), async (c) => {
    const form = await c.req.parseBody()
    const file = form.file
    if (!(file instanceof File)) throw validation('No file received (expected multipart field "file")')
    return c.json(await replaceMedia(c.var.ctx, param(c, 'id'), { filename: file.name, claimedMime: file.type, data: new Uint8Array(await file.arrayBuffer()) }))
  })
