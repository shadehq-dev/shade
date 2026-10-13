import * as z from 'zod'
import { LinkValue } from '../../entries/shared/values'

/**
 * The site layout around every page: header navigation and footer. Stored as the built-in singleton collections
 * `navigation` and `footer`, edited in the entry editor next to a live preview (decision 0008). These schemas are
 * the shape the public API and the site use; `pages.test.ts` checks that the collections still produce them.
 */
export const LayoutPart = z.enum(['navigation', 'footer'])
export type LayoutPart = z.infer<typeof LayoutPart>

const NavLink = z.object({
  label: z.string().trim().min(1).max(60),
  link: LinkValue
})

export const NavigationItem = NavLink.extend({
  /** One level of dropdown children. */
  children: z.array(NavLink).max(20).default([])
})
export type NavigationItem = z.infer<typeof NavigationItem>

export const NavigationContent = z.object({
  items: z.array(NavigationItem).max(12).default([]),
  /** Optional call-to-action button at the end of the header. */
  cta: NavLink.nullable().default(null)
})
export type NavigationContent = z.infer<typeof NavigationContent>

export const FooterContent = z.object({
  columns: z.array(z.object({
    title: z.string().trim().max(60),
    links: z.array(NavLink).max(20).default([])
  })).max(6).default([]),
  social: z.array(z.object({
    platform: z.enum(['facebook', 'instagram', 'linkedin', 'x', 'youtube', 'tiktok', 'github', 'mastodon']),
    url: z.url()
  })).max(10).default([]),
  /** Plain text; `{year}` is replaced with the current year when rendering. */
  copyright: z.string().max(200).default('')
})
export type FooterContent = z.infer<typeof FooterContent>

/** Content schema per layout part. */
export const LayoutSchemas = {
  navigation: NavigationContent,
  footer: FooterContent
} as const satisfies Record<LayoutPart, z.ZodType>

export type LayoutContent<K extends LayoutPart = LayoutPart> = z.infer<(typeof LayoutSchemas)[K]>
