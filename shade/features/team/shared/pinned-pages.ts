import * as z from 'zod'

/** How many pages a team member may pin under the Inbox. */
export const MAX_PINNED_PAGES = 8

/**
 * An admin page as it is pinned: its path, like `/orders` or `/collections/posts`. Plain segments only (no query, no
 * hash, no `//`, `.` or `..`). Which pages exist, and which this member may open, depends on the plugins and roles in
 * force, so the admin checks that when it builds the sidebar and leaves out a pin that no longer leads anywhere.
 */
export const PinnedPagePath = z.string().max(200).regex(/^\/[\w.~-]+(?:\/[\w.~-]+)*$/, 'An admin page path such as /orders')
  .refine(path => !path.split('/').some(segment => segment === '.' || segment === '..'), 'An admin page path such as /orders')

/** What a team member pinned, in the order they pinned it. */
export const SetPinnedPagesInput = z.object({
  paths: z.array(PinnedPagePath).max(MAX_PINNED_PAGES, `At most ${MAX_PINNED_PAGES} pages can be pinned`)
}).refine(input => new Set(input.paths).size === input.paths.length, { message: 'A page can be pinned once', params: { key: 'team.errors.pinnedTwice' }, path: ['paths'] })
export type SetPinnedPagesInput = z.infer<typeof SetPinnedPagesInput>

export const PinnedPages = z.object({ paths: z.array(z.string()) })
export type PinnedPages = z.infer<typeof PinnedPages>
