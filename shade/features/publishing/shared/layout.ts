import * as z from 'zod'
import { LinkValue } from '../../entries/shared'

/**
 * The site layout around every page as the read API gives it (`PublishedSiteData.navigation`, `.footer`): header
 * navigation and footer. Core keeps these shapes, which SHADE's renderers read (decision 0013); the website plugin
 * stores and serves them, and checks its collections still produce them.
 */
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
