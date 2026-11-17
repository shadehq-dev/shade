import type { Component } from 'vue'

/**
 * The admin patterns the gallery shows (plan admin-patterns). A pattern is added with one line here, plus the demo
 * component beside it: the demo shows the pattern in each of its states, using only Nuxt UI parts and the theme.
 * `title` is a translation key in `gallery/locales`.
 *
 * Example (AP1): { id: 'stat-card', title: 'gallery.patterns.statCard', demo: () => import('./StatCardDemo.vue') }
 */
export interface GalleryPattern {
  /** Used in the section's test id (`gallery-pattern-<id>`) and anchor. */
  id: string
  title: string
  demo: () => Promise<{ default: Component }>
}

export const galleryPatterns: GalleryPattern[] = []
