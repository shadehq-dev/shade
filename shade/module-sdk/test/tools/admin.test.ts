import { describe, expect, it } from 'vitest'
import { topBarProblems } from '../../tools/admin.ts'

const bar = '<UDashboardPanel id="orders"><template #header><AdminTopBar :title="title" /></template></UDashboardPanel>'

describe('the top bar of a plugin\'s admin pages', () => {
  it('passes pages that start with the admin\'s top bar, and full-screen pages with their own header', () => {
    expect(topBarProblems([{ file: 'admin/Orders.vue' }, { file: 'admin/Editor.vue', fullScreen: true }], {
      'admin/Orders.vue': bar,
      'admin/Editor.vue': '<div class="editor"><header>…</header></div>',
      'admin/Widget.vue': '<UCard />'
    })).toEqual([])
  })

  it('refuses a page without it, and any file that draws Nuxt UI\'s navbar itself', () => {
    expect(topBarProblems([{ file: 'admin/Orders.vue' }, { file: 'admin/Order.vue' }], {
      'admin/Orders.vue': '<UDashboardPanel id="orders"><template #header><UDashboardNavbar title="Orders" /></template></UDashboardPanel>',
      'admin/Order.vue': '<UDashboardPanel id="order"><template #body /></UDashboardPanel>',
      'admin/Header.vue': '<UDashboardNavbar title="x" />'
    })).toEqual([
      'admin/Orders.vue draws UDashboardNavbar itself',
      'admin/Header.vue draws UDashboardNavbar itself',
      'admin/Orders.vue has no AdminTopBar',
      'admin/Order.vue has no AdminTopBar'
    ])
  })
})
