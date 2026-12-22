import type { Component } from 'vue'

/**
 * The admin patterns the gallery shows (plan admin-patterns). A pattern is added with one line here, plus the demo
 * component beside it: the demo shows the pattern in each of its states, using only Nuxt UI parts and the theme.
 * `title` is a translation key in `gallery/locales`.
 */
export interface GalleryPattern {
  /** Used in the section's test id (`gallery-pattern-<id>`) and anchor. */
  id: string
  title: string
  demo: () => Promise<{ default: Component }>
}

export const galleryPatterns: GalleryPattern[] = [
  { id: 'page-header', title: 'gallery.patterns.pageHeader.title', demo: () => import('./PageHeaderDemo.vue') },
  { id: 'stat-card', title: 'gallery.patterns.statCard.title', demo: () => import('./StatCardDemo.vue') },
  { id: 'rank-list', title: 'gallery.patterns.rankList.title', demo: () => import('./RankListDemo.vue') },
  { id: 'bar-chart', title: 'gallery.patterns.barChart.title', demo: () => import('./BarChartDemo.vue') },
  { id: 'copy-field', title: 'gallery.patterns.copyField.title', demo: () => import('./CopyFieldDemo.vue') },
  { id: 'status-badge', title: 'gallery.patterns.statusBadge.title', demo: () => import('./StatusBadgeDemo.vue') },
  { id: 'key-value', title: 'gallery.patterns.keyValue.title', demo: () => import('./KeyValueDemo.vue') },
  { id: 'timeline', title: 'gallery.patterns.timeline.title', demo: () => import('./TimelineDemo.vue') },
  { id: 'contact-panel-list', title: 'gallery.patterns.contactPanelList.title', demo: () => import('./ContactPanelListDemo.vue') },
  { id: 'list-detail', title: 'gallery.patterns.listDetail.title', demo: () => import('./ListDetailDemo.vue') },
  { id: 'setting-row', title: 'gallery.patterns.settingRow.title', demo: () => import('./SettingRowDemo.vue') },
  { id: 'connection-card', title: 'gallery.patterns.connectionCard.title', demo: () => import('./ConnectionCardDemo.vue') },
  { id: 'section-label', title: 'gallery.patterns.sectionLabel.title', demo: () => import('./SectionLabelDemo.vue') },
  { id: 'alert-banner', title: 'gallery.patterns.alertBanner.title', demo: () => import('./AlertBannerDemo.vue') },
  { id: 'data-table', title: 'gallery.patterns.dataTable.title', demo: () => import('./DataTableDemo.vue') }
]
