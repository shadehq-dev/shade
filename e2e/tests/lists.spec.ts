import { expect, test } from '../test'
import { expectAccessible } from '../a11y'

// The lists' shared pieces (frontend plan step 4): one empty state, a pager only with more than one page, and a failed
// request shown as one, with a retry, instead of as an empty list. Both states meet WCAG 2.1 AA (decision 0019). On the
// entry-probe fixture's posts (decision 0059: the built-in collections are forms only).

test('an empty list says so once, without a pager', async ({ page }) => {
  await page.goto('/collections/entry-probe-posts')
  await page.getByPlaceholder('Search…').first().fill(`nothing-${Date.now()}`)
  await expect(page.getByText('Nothing matches')).toBeVisible()
  await expect(page.getByText('No data')).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: /pagination/i })).toHaveCount(0)
  await expectAccessible(page)
})

test('a list that could not be loaded says so, and loads again on retry', async ({ page }) => {
  let fail = true
  await page.route(/\/api\/collections\/entry-probe-posts(\?|$)/, async (route) => {
    if (!fail) return route.fallback()
    await route.fulfill({ status: 500, json: { error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' } } })
  })
  await page.goto('/collections/entry-probe-posts')
  const alert = page.getByRole('alert').filter({ hasText: 'This could not be loaded.' })
  await expect(alert).toBeVisible()
  await expect(page.getByText('No Posts yet')).toHaveCount(0)
  await expectAccessible(page)

  fail = false
  await alert.getByRole('button', { name: 'Try again' }).click()
  await expect(alert).toHaveCount(0)
  await expect(page.getByRole('table')).toBeVisible()
})
