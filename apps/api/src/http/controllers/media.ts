import { cropMedia, deleteMedia, getMedia, getMediaUsage, listMedia, replaceMedia, updateMedia, uploadMedia, validation } from '@shadestack/core/services'
import { CropMediaInput, MAX_UPLOAD_BYTES, MediaListQuery, UpdateMediaInput } from '@shadestack/core/schema'
import { bodyLimit } from 'hono/body-limit'
import type { Ctx } from '../env'
import { body, param, query } from '../input'

/** Several files per request are allowed; the service still checks each file's size. */
const UPLOAD_REQUEST_LIMIT = MAX_UPLOAD_BYTES * 10

/** Route middleware: the larger body limits of the two upload routes (the API's default is BODY_LIMIT_BYTES). */
const tooLarge = () => {
  throw validation({ key: 'api.errors.uploadTooLarge' }, 'Upload too large')
}
export const uploadLimit = bodyLimit({ maxSize: UPLOAD_REQUEST_LIMIT, onError: tooLarge })
export const replaceLimit = bodyLimit({ maxSize: MAX_UPLOAD_BYTES + 64 * 1024, onError: tooLarge })

/** The media library (routes/api.ts: /api/media). */
export const index = async (c: Ctx) => c.json(await listMedia(c.var.ctx, query(c, MediaListQuery)))

/**
 * Multipart upload: one or more parts named `file`. Responds with the created Media items.
 * The service does the real validation (sniffed type, size).
 */
export async function store(c: Ctx) {
  const form = await c.req.parseBody({ all: true })
  const parts = ([] as unknown[]).concat(form.file ?? []).filter((part): part is File => part instanceof File)
  if (!parts.length) throw validation({ key: 'api.errors.noFileReceived' }, 'No file received (expected multipart field "file")')

  const created = []
  for (const file of parts) {
    created.push(await uploadMedia(c.var.ctx, {
      filename: file.name,
      claimedMime: file.type,
      data: new Uint8Array(await file.arrayBuffer())
    }))
  }
  return c.json(created, 201)
}

export const show = async (c: Ctx) => c.json(await getMedia(c.var.ctx, param(c, 'id')))
export const update = async (c: Ctx) => c.json(await updateMedia(c.var.ctx, param(c, 'id'), await body(c, UpdateMediaInput)))

/** 409 when the item is still used by a page, an entry (navigation, footer, posts…) or the settings. */
export async function destroy(c: Ctx) {
  await deleteMedia(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}

export const usage = async (c: Ctx) => c.json(await getMediaUsage(c.var.ctx, param(c, 'id')))
export const crop = async (c: Ctx) => c.json(await cropMedia(c.var.ctx, param(c, 'id'), await body(c, CropMediaInput)))

/** Multipart with one part named `file`: replaces the item's file in place (same kind: image or PDF). */
export async function replace(c: Ctx) {
  const form = await c.req.parseBody()
  const file = form.file
  if (!(file instanceof File)) throw validation({ key: 'api.errors.noFileReceived' }, 'No file received (expected multipart field "file")')
  return c.json(await replaceMedia(c.var.ctx, param(c, 'id'), { filename: file.name, claimedMime: file.type, data: new Uint8Array(await file.arrayBuffer()) }))
}
