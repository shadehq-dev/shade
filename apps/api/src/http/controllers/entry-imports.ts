import { checkEntryImport, entryImportProblemsCsv, getEntryImport, startEntryImport, validation } from '@shadestack/core/services'
import { IMPORT_MAX_BYTES, ImportOptions } from '@shadestack/core/schema'
import { attachmentHeaders } from '../download.ts'
import type { Ctx } from '../env.ts'
import { param } from '../input.ts'
import { limitBody } from '../middleware/body-limit.ts'

/*
 * Importing entries into one collection (routes/api.ts: /api/collections/:slug/imports; decision 0005 point 15). Session
 * only: a bulk change, as the team member who starts it.
 */

/** The file's limit (5 MB) with room for the form around it, instead of the default body limit. */
export const fileLimit = limitBody(IMPORT_MAX_BYTES + 64 * 1024, 'api.errors.uploadTooLarge', 'Upload too large')

/** Multipart: the file in `file`, the language of its rows in `locale`, and `skipErrors` (`true`) for a run. */
async function upload(c: Ctx) {
  const form = await c.req.parseBody()
  const file = form.file
  if (!(file instanceof File)) throw validation({ key: 'api.errors.noFileReceived' }, 'No file received (expected multipart field "file")')
  const options = ImportOptions.parse({
    ...(typeof form.locale === 'string' && form.locale ? { locale: form.locale } : {}),
    skipErrors: form.skipErrors === 'true'
  })
  return { file: { name: file.name, data: new Uint8Array(await file.arrayBuffer()) }, options }
}

/** The dry run: per row a new draft, an update of which entry, or what is wrong. Writes nothing. */
export async function check(c: Ctx) {
  const { file, options } = await upload(c)
  return c.json(await checkEntryImport(c.var.ctx, param(c, 'slug'), file, options))
}

/** Starts the import (checked again), saved by the worker; answers the import to follow. */
export async function start(c: Ctx) {
  const { file, options } = await upload(c)
  return c.json(await startEntryImport(c.var.ctx, param(c, 'slug'), file, options), 201)
}

export const show = async (c: Ctx) => c.json(await getEntryImport(c.var.ctx, param(c, 'slug'), param(c, 'id')))

/** The rows it skipped or could not save, with why, as CSV. */
export async function problems(c: Ctx) {
  const csv = await entryImportProblemsCsv(c.var.ctx, param(c, 'slug'), param(c, 'id'))
  return c.body(csv, 200, { 'content-type': 'text/csv; charset=utf-8', ...attachmentHeaders(`${param(c, 'slug')}-import-problems.csv`) })
}
