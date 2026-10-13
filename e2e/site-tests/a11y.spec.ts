import { expect, test } from '@playwright/test'
import { expectAccessible } from '../a11y'

// Every kind of page the site has (decision 0019: visitor pages target WCAG 2.1 AA).
// The consent banner is open on each of them (the test-consent plugin is on and nothing was chosen yet).
const paths = ['/', '/over-ons', '/en', '/nieuws', '/nieuws/nieuw-fietsenrek', '/winkel', '/winkel/poster', '/winkelwagen', '/afspraak', '/aanmelden', '/zoeken', '/account', '/en/account', '/bestaat-niet', '/en/404']

for (const path of paths) {
  test(`${path} meets WCAG 2.1 AA`, async ({ page }) => {
    await page.goto(path)
    await page.waitForLoadState('networkidle')
    await expectAccessible(page)
  })
}

test('the phone menu, opened, meets WCAG 2.1 AA', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Menu' }).click()
  await expect(page.getByRole('navigation', { name: 'Hoofdmenu' }).getByRole('link', { name: 'Over ons' })).toBeVisible()
  await expectAccessible(page)
})
