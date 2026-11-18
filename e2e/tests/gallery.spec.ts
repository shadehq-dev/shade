import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expectAccessible } from '../a11y.ts'
import { expect, test } from '../test.ts'

/*
 * The component gallery (plan admin-patterns, AP0): a development tool the e2e build carries and a production build
 * never does (apps/admin/modules/shade-gallery.ts). One image per section, at desktop width and 375 px, in light and
 * dark, so a restyle (TS5) is reviewed from one page. Images go to the test's output folder, and to GALLERY_SHOTS_DIR
 * when that is set: `GALLERY_SHOTS_DIR=<folder> pnpm test:e2e:run gallery`.
 */
const SIZES = [{ name: 'desktop', width: 1280, height: 900 }, { name: 'phone', width: 375, height: 812 }]
const MODES = ['light', 'dark'] as const

for (const size of SIZES) {
  for (const mode of MODES) {
    test(`the gallery at ${size.name} in ${mode}: one image per section, and accessible`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: size.width, height: size.height })
      await page.emulateMedia({ colorScheme: mode })
      await page.goto('/gallery')
      const gallery = page.getByTestId('gallery')
      await expect(gallery).toBeVisible()
      await page.evaluate(() => document.fonts.ready.then(() => undefined))
      await expect(page.locator('html')).toHaveClass(mode === 'dark' ? /dark/ : /light|^$/)

      // Checked first; then a tall window, so no section sits under the sticky header or is cut by a scroll.
      await expectAccessible(page)
      await page.setViewportSize({ width: size.width, height: 4000 })

      const sections = gallery.locator('section[data-testid^="gallery-"]')
      const count = await sections.count()
      expect(count).toBeGreaterThanOrEqual(7)
      const folder = process.env.GALLERY_SHOTS_DIR
      if (folder) mkdirSync(folder, { recursive: true })
      for (let index = 0; index < count; index++) {
        const section = sections.nth(index)
        const id = (await section.getAttribute('id'))!
        const file = `${size.name}-${mode}-${id}.png`
        const image = await section.screenshot({ animations: 'disabled', path: folder ? join(folder, file) : undefined })
        await testInfo.attach(file, { body: image, contentType: 'image/png' })
      }
    })
  }
}

test('the gallery\'s overlays open, and the page stays accessible with a modal and a toast showing', async ({ page }) => {
  await page.goto('/gallery')
  await page.getByTestId('gallery-show-toast').click()
  await expect(page.getByText('Your changes are live.', { exact: true })).toBeVisible()
  await page.getByTestId('gallery-open-modal').click()
  const dialog = page.getByRole('dialog', { name: 'A modal' })
  await expect(dialog).toBeVisible()
  await expectAccessible(page)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toHaveCount(0)
})

test('the gallery shows every admin pattern, and their controls work by keyboard', async ({ page }) => {
  await page.goto('/gallery')
  for (const id of ['page-header', 'stat-card', 'rank-list', 'bar-chart', 'copy-field', 'status-badge', 'key-value', 'timeline', 'list-detail', 'setting-row', 'connection-card', 'section-label']) {
    await expect(page.getByTestId(`gallery-pattern-${id}`)).toBeVisible()
  }
  await expect(page.getByTestId('gallery-patterns-empty')).toHaveCount(0)

  // A stat's change is said in words, not only by an arrow.
  await expect(page.getByTestId('gallery-pattern-stat-card')).toContainText('20% more than the 30 days before')
  await expect(page.getByTestId('gallery-pattern-stat-card')).toContainText('The same as the 30 days before')
  await expect(page.getByTestId('gallery-pattern-stat-card')).toContainText('New: none in the 30 days before')

  // A chart says its figures in a line of text, and in a table on request.
  const chart = page.getByTestId('gallery-pattern-bar-chart')
  await expect(chart.getByRole('img', { name: /^Page views and visitors per day\. In all: / }).first()).toBeVisible()
  await expect(chart).toContainText('Nothing yet: every bar is zero.')
  await chart.getByText('Show as a table').first().focus()
  await page.keyboard.press('Enter')
  const table = chart.getByRole('table', { name: 'Page views and visitors per day' }).first()
  await expect(table.getByRole('row')).toHaveCount(31)
  await expect(table.getByRole('columnheader', { name: 'Visitors' })).toBeVisible()

  // A masked value shows on request; Copy copies it either way.
  const key = page.getByRole('group', { name: 'API key' })
  await expect(key.locator('code')).not.toContainText('shd_')
  await key.getByRole('button', { name: 'Show API key' }).press('Enter')
  await expect(key.locator('code')).toHaveText('shd_example_8c1f0e6b2a9d4c7e')
  await key.getByRole('button', { name: 'Hide API key' }).click()
  await expect(key.locator('code')).not.toContainText('shd_')

  // A setting row's switch is named by its label and described by its line of help; read only, it can't be changed.
  const rows = page.getByTestId('gallery-pattern-setting-row')
  const send = rows.getByRole('switch', { name: 'Send build markers' })
  await expect(send).toHaveAccessibleDescription('Each site build is marked on the error server.')
  await expect(send).not.toBeChecked()
  await send.press('Space')
  await expect(send).toBeChecked()
  await expect(rows.getByRole('switch', { name: 'Ask before booking' })).toHaveAccessibleDescription('Switch on email first.')
  await expect(rows.getByRole('switch', { name: 'Only admins' })).toBeDisabled()

  // A connection says its state in words, and connects from its button.
  const sendcloud = page.getByRole('group', { name: 'Sendcloud' })
  await expect(sendcloud).toContainText('Not connected')
  await expect(sendcloud).toContainText('Shipping addresses, Order numbers')
  await sendcloud.getByRole('button', { name: 'Connect Sendcloud' }).click()
  await expect(sendcloud).toContainText('Connected')
  await expect(sendcloud).toContainText('shop-42')
  await expect(sendcloud.getByRole('button', { name: 'Disconnect Sendcloud' })).toBeVisible()
})

test('a list\'s item opens beside it on a wide screen and as a sheet on a phone; states, facts and history are said in words', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/gallery')

  // A state is a word beside its dot; a fact without a value is left out; a history entry carries its time.
  await expect(page.getByTestId('gallery-pattern-status-badge')).toContainText('Awaiting payment')
  const facts = page.getByTestId('gallery-pattern-key-value')
  await expect(facts.locator('dt')).toHaveText(['Status', 'Placed', 'Payment', 'Address'])
  const history = page.getByTestId('gallery-pattern-timeline')
  await expect(history.locator('time').first()).toHaveAttribute('datetime', '2026-11-12T13:03:00Z')
  await expect(history).toContainText('Nothing has happened yet.')

  // Wide: beside the list, focused, and Escape gives the focus back to the row's button.
  const list = page.getByTestId('gallery-pattern-list-detail')
  const number = list.getByRole('button', { name: '2026-000042' })
  await number.click()
  const detail = list.getByRole('complementary', { name: 'Order 2026-000042' })
  await expect(detail).toBeFocused()
  await expect(detail).toContainText('Awaiting payment')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(detail).toHaveCount(0)
  await expect(number).toBeFocused()

  // A phone: a sheet, closed by its button.
  await page.setViewportSize({ width: 375, height: 812 })
  await list.getByRole('button', { name: '2026-000041' }).click()
  const sheet = page.getByRole('dialog', { name: 'Order 2026-000041' })
  await expect(sheet).toContainText('Paid')
  await expectAccessible(page)
  await sheet.getByRole('button', { name: 'Close' }).click()
  await expect(sheet).toHaveCount(0)
})
