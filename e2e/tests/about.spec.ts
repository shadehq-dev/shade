import { expectAccessible } from '../a11y.ts'
import { expect, test } from '../test.ts'

/*
 * The About screen (decision 0020, amended 28 October 2026): from the user menu, SHADE's version and licence, the
 * NOTICE of the running build and the licences of the packages it carries.
 */
test('shows the build\'s NOTICE, version and third-party licences, from the user menu', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Test Admin' }).click()
  await page.getByRole('menuitem', { name: 'About SHADE' }).click()
  await expect(page).toHaveURL(/\/about$/)

  const about = page.getByTestId('about')
  await expect(about.getByRole('heading', { level: 2, name: /^SHADE \d+\.\d+\.\d+/ })).toBeVisible()
  await expect(about.getByText('under the Apache License 2.0')).toBeVisible()
  // The NOTICE as the built API has it (scripts/build.mjs copies the repository's).
  const notice = page.getByTestId('about-notice')
  await expect(notice).toContainText('SHADE\nCopyright 2026 RG Digital (rg-digital.dev)')
  await expect(notice).toContainText('This product is based on SHADE (https://shadehq.dev).')

  // The third-party packages, found by name or licence.
  const list = page.getByTestId('about-third-party')
  await expect(list.getByRole('listitem').first()).toBeVisible()
  await page.getByRole('textbox', { name: 'Find a package or licence' }).fill('vaul-vue')
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await expect(list.getByRole('listitem')).toContainText('MIT')
  await expectAccessible(page)
})

test('an About page that could not be loaded says so, and loads again on retry', async ({ page }) => {
  let fail = true
  await page.route('**/api/about', route => (fail ? route.fulfill({ status: 500, json: { error: { code: 'INTERNAL', message: 'Something went wrong' } } }) : route.fallback()))
  await page.goto('/about')
  await expect(page.getByRole('alert').filter({ hasText: 'This could not be loaded.' })).toBeVisible()
  await expect(page.getByTestId('about')).toHaveCount(0)
  fail = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByTestId('about')).toBeVisible()
})
