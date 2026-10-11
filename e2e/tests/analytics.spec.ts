import { expect, test } from '@playwright/test'

test('switches analytics on and shows what was counted', async ({ page }) => {
  await page.goto('/analytics')
  const counting = page.getByRole('switch', { name: 'Count page views' })
  if (!await counting.isChecked()) {
    await counting.click()
    await expect(page.getByText('Analytics are on').first()).toBeVisible()
  }

  // A page view, as the site's script sends it (from an ordinary browser).
  const path = `/test-${Date.now()}`
  const sent = await page.request.post('/api/visitor/analytics/hit', {
    headers: { 'content-type': 'text/plain', 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15' },
    data: JSON.stringify({ path, referrer: 'https://www.example.org/links' })
  })
  expect(sent.status()).toBe(204)

  await page.reload()
  await page.getByRole('combobox', { name: 'Period' }).click()
  await page.getByRole('option', { name: 'Last 90 days' }).click()
  await expect(page.getByTestId('analytics-pages')).toContainText(path)
  await expect(page.getByText('example.org')).toBeVisible()
})
