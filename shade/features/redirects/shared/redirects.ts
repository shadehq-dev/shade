import * as z from 'zod'
import { Id, ListQuery, Timestamp } from '../../../platform/common'

/*
 * Redirects (decision 0012): old paths of the site that send visitors elsewhere, so renamed pages and removed
 * item pages keep working links. The site build turns them into redirect pages.
 */

/** A site path: starts with `/`, no host, no query or fragment, no `..`. Stored without a trailing slash. */
export const RedirectPath = z.string().trim().min(1).max(500)
  .regex(/^\/[^\s?#]*$/, 'A path starting with /, without spaces, ? or #')
  .refine(path => !path.split('/').includes('..'), 'No .. in paths')
  .transform(path => (path.length > 1 ? path.replace(/\/+$/, '') : path))

/** Where a redirect goes: a site path or a full http(s) URL. */
export const RedirectTarget = z.union([RedirectPath, z.url({ protocol: /^https?$/ }).max(2000)])

export const RedirectStatus = z.union([z.literal(301), z.literal(302)])

export const RedirectSource = z.enum(['manual', 'page', 'item', 'plugin'])

export const Redirect = z.object({
  id: Id,
  from: z.string(),
  to: z.string(),
  /** 301: moved for good (search engines update); 302: for now. */
  status: RedirectStatus,
  /** Who made it: an editor, a page rename, or a plugin that was switched off. */
  source: RedirectSource,
  note: z.string().nullable(),
  createdAt: Timestamp
})
export type Redirect = z.infer<typeof Redirect>

export const CreateRedirectInput = z.object({
  from: RedirectPath,
  to: RedirectTarget,
  status: RedirectStatus.default(301),
  note: z.string().trim().max(200).optional()
})
export type CreateRedirectInput = z.infer<typeof CreateRedirectInput>

export const RedirectListQuery = ListQuery.pick({ page: true, perPage: true, search: true })
export type RedirectListQuery = z.infer<typeof RedirectListQuery>
