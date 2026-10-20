import {
  createPage,
  createPreviewLink,
  deletePage,
  getPage,
  getPageVersion,
  listBlockTypes,
  listPages,
  listPageVersions,
  publishPage,
  restorePageVersion,
  saveDraft,
  savePageLanguage,
  unpublishPage,
  updatePageMeta
} from '@shadestack/core/services'
import {
  CreatePageInput,
  Id,
  ListQuery,
  PageListQuery,
  PublishInput,
  RestoreVersionInput,
  SaveDraftInput,
  SavePageLanguageInput,
  UpdatePageMetaInput
} from '@shadestack/core/schema'
import * as z from 'zod'
import type { Ctx } from '../env'
import { body, param, query } from '../input'

const Locale = z.object({ locale: z.string().max(10).optional() })
const PreviewBody = z.object({ versionId: Id.optional(), locale: z.string().max(10).optional() })

/** Pages and their versions (routes/api.ts: /api/pages). */
export const index = async (c: Ctx) => c.json(await listPages(c.var.ctx, query(c, PageListQuery)))
export const store = async (c: Ctx) => c.json(await createPage(c.var.ctx, await body(c, CreatePageInput)), 201)
export const show = async (c: Ctx) => c.json(await getPage(c.var.ctx, param(c, 'id')))
export const update = async (c: Ctx) => c.json(await updatePageMeta(c.var.ctx, param(c, 'id'), await body(c, UpdatePageMetaInput)))

export async function destroy(c: Ctx) {
  await deletePage(c.var.ctx, param(c, 'id'))
  return c.body(null, 204)
}

/** Saves a new version. 409 when `baseVersionId` is stale (someone else saved in between). */
export const saveDraftVersion = async (c: Ctx) => c.json(await saveDraft(c.var.ctx, param(c, 'id'), await body(c, SaveDraftInput)))
export const saveLanguage = async (c: Ctx) => c.json(await savePageLanguage(c.var.ctx, param(c, 'id'), await body(c, SavePageLanguageInput)))
export const publish = async (c: Ctx) => c.json(await publishPage(c.var.ctx, param(c, 'id'), await body(c, PublishInput)))
export const unpublish = async (c: Ctx) => c.json(await unpublishPage(c.var.ctx, param(c, 'id')))

/** `{ token, url, expiresAt }` — a 10-minute link to the draft on the site's /preview route. */
export async function preview(c: Ctx) {
  const { versionId, locale } = await body(c, PreviewBody)
  return c.json(await createPreviewLink(c.var.ctx, param(c, 'id'), versionId, c.var.runtime.config.APP_SECRET, locale))
}

export const versions = async (c: Ctx) => c.json(await listPageVersions(c.var.ctx, param(c, 'id'), query(c, ListQuery)))
export const version = async (c: Ctx) =>
  c.json(await getPageVersion(c.var.ctx, param(c, 'id'), param(c, 'versionId'), query(c, Locale)))

/** Copies the version into a new latest version. 409 when `baseVersionId` is stale. */
export const restoreVersion = async (c: Ctx) =>
  c.json(await restorePageVersion(c.var.ctx, param(c, 'id'), param(c, 'versionId'), await body(c, RestoreVersionInput)))

/** Block definitions without Zod schemas (serializable), for the page editor (/api/blocks). */
export const blockTypes = async (c: Ctx) => c.json(await listBlockTypes(c.var.ctx))
