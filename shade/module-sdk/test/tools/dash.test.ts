import { describe, expect, it } from 'vitest'
import { topBarProblems } from '../../tools/dash.ts'

const bar = '<UDashboardPanel id="orders"><template #header><DashTopBar :title="title" /></template></UDashboardPanel>'

describe('the top bar of a module\'s admin pages', () => {
  it('passes pages that start with the admin\'s top bar, and full-screen pages with their own header', () => {
    expect(topBarProblems([{ file: 'dash/Orders.vue' }, { file: 'dash/Editor.vue', fullScreen: true }], {
      'dash/Orders.vue': bar,
      'dash/Editor.vue': '<div class="editor"><header>…</header></div>',
      'dash/Widget.vue': '<UCard />'
    })).toEqual([])
  })

  it('refuses a page without it, and any file that draws Nuxt UI\'s navbar itself', () => {
    expect(topBarProblems([{ file: 'dash/Orders.vue' }, { file: 'dash/Order.vue' }], {
      'dash/Orders.vue': '<UDashboardPanel id="orders"><template #header><UDashboardNavbar title="Orders" /></template></UDashboardPanel>',
      'dash/Order.vue': '<UDashboardPanel id="order"><template #body /></UDashboardPanel>',
      'dash/Header.vue': '<UDashboardNavbar title="x" />'
    })).toEqual([
      'dash/Orders.vue draws UDashboardNavbar itself',
      'dash/Header.vue draws UDashboardNavbar itself',
      'dash/Orders.vue has no DashTopBar',
      'dash/Order.vue has no DashTopBar'
    ])
  })
})
