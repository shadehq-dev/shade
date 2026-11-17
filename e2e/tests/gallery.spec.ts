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

      // Checked first; the sticky header is then taken out of the way, so it doesn't cover a section's top edge.
      await expectAccessible(page)
      await page.addStyleTag({ content: '[data-slot="header"] { display: none !important }' })

      const sections = gallery.locator('section[data-testid^="gallery-"]')
      const count = await sections.count()
      expect(count).toBeGreaterThanOrEqual(7)
      const folder = process.env.GALLERY_SHOTS_DIR
      if (folder) mkdirSync(folder, { recursive: true })
      for (let index = 0; index < count; index++) {
        const section = sections.nth(index)
        const id = (await section.getAttribute('id'))!
        const file = `${size.name}-${mode}-${id}.png`
        await section.scrollIntoViewIfNeeded()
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

test('the patterns section says so while no pattern is registered', async ({ page }) => {
  await page.goto('/gallery')
  await expect(page.getByTestId('gallery-patterns-empty')).toBeVisible()
})
