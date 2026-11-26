import { expect, test } from '../test.ts'
import { expectAccessible } from '../a11y.ts'

// The lists' shared pieces (frontend plan step 4): one empty state, a pager only with more than one page, and a failed
// request shown as one, with a retry, instead of as an empty list. Both states meet WCAG 2.1 AA (decision 0015). On the
// entry-probe fixture's posts (decision 0012: the built-in collections are forms only).

test('an empty list says so once, without a pager', async ({ page }) => {
  await page.goto('/collections/entry-probe-posts')
  await page.getByPlaceholder('Search…').first().fill(`nothing-${Date.now()}`)
  await expect(page.getByText('Nothing matches')).toBeVisible()
  await expect(page.getByText('No data')).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: /pagination/i })).toHaveCount(0)
  await expectAccessible(page)
})

test('a list that could not be loaded says so, and loads again on retry', async ({ page }) => {
  const LIST = /\/api\/collections\/entry-probe-posts(\?|$)/
  let fail = true
  await page.route(LIST, async (route) => {
    if (!fail) return route.fallback()
    await route.fulfill({ status: 500, json: { error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' } } })
  })
  // Each step waits for the list's answer before it looks at the screen: under load the admin can take longer to
  // load than an expectation waits.
  const listed = () => page.waitForResponse(response => LIST.test(response.url()))
  const failed = listed()
  await page.goto('/collections/entry-probe-posts')
  expect((await failed).status()).toBe(500)
  const alert = page.getByRole('alert').filter({ hasText: 'This could not be loaded.' })
  await expect(alert).toBeVisible()
  await expect(page.getByText('No Posts yet')).toHaveCount(0)
  await expectAccessible(page)

  fail = false
  const loaded = listed()
  await alert.getByRole('button', { name: 'Try again' }).click()
  expect((await loaded).ok()).toBe(true)
  await expect(alert).toHaveCount(0)
  await expect(page.getByRole('table')).toBeVisible()
})
