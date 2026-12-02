import { expect, test } from '../test.ts'
import { createTeamMember, signIn } from '../helpers.ts'
import { expectAccessible } from '../a11y.ts'

/** Settings › Appearance (decision 0012 point 12), on members of their own so the shared admin keeps its look. */
async function memberPage(browser: import('@playwright/test').Browser, request: import('@playwright/test').APIRequestContext, role: 'admin' | 'editor') {
  const email = `look-${role}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@shade.test`
  const password = `pw-${crypto.randomUUID()}`
  await createTeamMember(request, { email, name: `Look ${role}`, role, password })
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const page = await context.newPage()
  await signIn(page, email, password)
  return { context, page }
}

test('picks a preset, shows it at once, and keeps it once saved for you', async ({ browser, request }) => {
  const { context, page } = await memberPage(browser, request, 'editor')
  await page.goto('/appearance')
  const html = page.locator('html')
  await expect(html).toHaveAttribute('data-density', 'standard')

  // The screen changes as the preset is picked, before anything is saved.
  await page.getByRole('radio', { name: /Console/ }).check({ force: true })
  await expect(html).toHaveAttribute('data-density', 'compact')
  await expect(html).toHaveAttribute('data-labels', 'mono')
  // Mono labels are for form fields' labels: buttons keep their own text.
  await expect(page.getByRole('button', { name: 'Save for me' })).toHaveCSS('text-transform', 'none')
  await expect(page.getByText('Accent colour', { exact: true })).toHaveCSS('text-transform', 'uppercase')

  // Leaving without saving puts the saved theme back.
  await page.goto('/settings-home')
  await expect(html).toHaveAttribute('data-density', 'standard')

  await page.goto('/appearance')
  await page.getByRole('radio', { name: /Console/ }).check({ force: true })
  await page.getByRole('button', { name: 'Save for me' }).click()
  await expect(page.getByText('Your theme is saved').first()).toBeVisible()
  const own = await (await page.request.get('/api/me/appearance')).json() as { source: string, own: { density: string } | null }
  expect(own.source).toBe('own')
  expect(own.own?.density).toBe('compact')

  await page.reload()
  await expect(html).toHaveAttribute('data-density', 'compact')

  // Reset takes the own theme away again.
  await page.getByRole('button', { name: 'Reset' }).click()
  await expect(page.getByText('Your own theme is removed').first()).toBeVisible()
  await expect(html).toHaveAttribute('data-density', 'standard')
  await context.close()
})

test('names the failing pair next to the accent when a colour is too faint', async ({ browser, request }) => {
  const { context, page } = await memberPage(browser, request, 'editor')
  await page.goto('/appearance')
  await page.getByLabel('Accent colour').fill('#f5f5a0')
  await expect(page.getByTestId('appearance-error')).toHaveText(/Too little contrast: accent on the page/)
  await expect(page.getByTestId('appearance-error')).toHaveAttribute('aria-live', 'polite')
  await expect(page.getByRole('status').filter({ hasText: 'Too little contrast' })).toHaveCount(1)
  // The server refuses it too, with the same pair on the same field.
  await page.getByRole('button', { name: 'Save for me' }).click()
  await expect(page.getByLabel('Accent colour')).toHaveAttribute('aria-describedby', /.+/)
  expect((await (await page.request.get('/api/me/appearance')).json() as { own: unknown }).own).toBeNull()
  await context.close()
})

test('offers the team default only to those who may change settings', async ({ browser, request, page: admin }) => {
  const { context, page } = await memberPage(browser, request, 'editor')
  await page.goto('/appearance')
  await expect(page.getByRole('button', { name: 'Save for me' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Make it the team\'s default' })).toHaveCount(0)
  await context.close()

  await admin.goto('/appearance')
  await expect(admin.getByRole('button', { name: 'Make it the team\'s default' })).toBeVisible()
  await expectAccessible(admin)
})

test('the Rail theme collapses the sidebar until the member chooses, and then their choice stays', async ({ browser, request }) => {
  const { context, page } = await memberPage(browser, request, 'editor')
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/appearance')
  const sidebar = page.locator('#dashboard-sidebar-default')
  await expect(sidebar).toHaveAttribute('data-collapsed', 'false')
  await page.getByRole('radio', { name: /Rail/ }).check({ force: true })
  await page.getByRole('button', { name: 'Save for me' }).click()
  await expect(page.getByText('Your theme is saved').first()).toBeVisible()

  // The next start collapses it; the theme's choice is not the member's own.
  await page.reload()
  await expect(sidebar).toHaveAttribute('data-collapsed', 'true')
  await page.reload()
  await expect(sidebar).toHaveAttribute('data-collapsed', 'true')

  // Their own toggle wins from then on.
  await page.getByTestId('sidebar-collapse').click()
  await expect(sidebar).toHaveAttribute('data-collapsed', 'false')
  await page.reload()
  await expect(sidebar).toHaveAttribute('data-collapsed', 'false')
  await context.close()
})

test('a sidebar choice stored by another member, or a cookie left by it, does not decide this member\'s start', async ({ browser, request }) => {
  const first = await memberPage(browser, request, 'editor')
  await first.page.setViewportSize({ width: 1280, height: 720 })
  await first.page.goto('/')
  await first.page.getByTestId('sidebar-collapse').click()
  await expect(first.page.locator('#dashboard-sidebar-default')).toHaveAttribute('data-collapsed', 'true')
  await first.context.close()

  // Another member, a theme without the rail, and a collapsed cookie left behind: it starts expanded and stores nothing.
  const second = await memberPage(browser, request, 'editor')
  const { page } = second
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.context().addCookies([{ name: 'dashboard-sidebar-default', value: encodeURIComponent(JSON.stringify({ size: 15, collapsed: true })), url: new URL(page.url()).origin }])
  await page.goto('/')
  await expect(page.locator('#dashboard-sidebar-default')).toHaveAttribute('data-collapsed', 'false')
  await page.reload()
  await expect(page.locator('#dashboard-sidebar-default')).toHaveAttribute('data-collapsed', 'false')
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('shade:sidebar-chosen:')))).toEqual([])
  await second.context.close()
})
