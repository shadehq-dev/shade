import { createEntryPreview, createReleasePreview, listPreviewShares, previewFrontends, revokePreviewShare } from '@shadestack/core/services'
import { CreateEntryPreviewInput, CreatePreviewInput } from '@shadestack/core/schema'
import type { Ctx } from '../env.ts'
import { body, param } from '../input.ts'

/**
 * Core previews of entries and releases (routes/api.ts; C14): the frontends that preview, a preview or share link of
 * an entry or a release (signed in, never a token), its share links, and revoking one.
 */
export const frontends = async (c: Ctx) => c.json(await previewFrontends(c.var.ctx))
export const entry = async (c: Ctx) => c.json(await createEntryPreview(c.var.ctx, param(c, 'slug'), param(c, 'id'), await body(c, CreateEntryPreviewInput)), 201)
export const release = async (c: Ctx) => c.json(await createReleasePreview(c.var.ctx, param(c, 'id'), await body(c, CreatePreviewInput)), 201)
export const entryShares = async (c: Ctx) => c.json(await listPreviewShares(c.var.ctx, { collection: param(c, 'slug'), entryId: param(c, 'id') }))
export const releaseShares = async (c: Ctx) => c.json(await listPreviewShares(c.var.ctx, { releaseId: param(c, 'id') }))
export const revoke = async (c: Ctx) => {
  await revokePreviewShare(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}
