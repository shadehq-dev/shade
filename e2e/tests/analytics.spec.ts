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
  const sent = await page.request.post('/api/v1/visitor/analytics/hit', {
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

/*
 * Other sites (decision 0041): registered on the analytics screen, counted from their own address only.
 */
test('counts the page views of another registered site', async ({ page }) => {
  const stamp = Date.now()
  const origin = `https://shop-${stamp}.example.test`
  await page.goto('/analytics')
  const card = page.getByTestId('analytics-sites')
  await card.getByRole('button', { name: 'Add a site' }).click()
  await card.getByLabel('Name').fill(`Shop ${stamp}`)
  await card.getByLabel('Address').fill(`${origin}/`)
  await card.getByRole('button', { name: 'Add', exact: true }).click()
  const snippet = card.locator('code', { hasText: 'data-site="site_' })
  await expect(snippet).toContainText('/api/v1/visitor/analytics/script.js')
  const key = /data-site="([^"]+)"/.exec(await snippet.textContent() ?? '')![1]!

  const send = (from: string) => page.request.post('/api/v1/visitor/analytics/hit', {
    data: JSON.stringify({ path: '/products', site: key }),
    headers: { 'content-type': 'text/plain', 'origin': from, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; rv:131.0) Gecko/20100101 Firefox/131.0' }
  })
  expect((await send(origin)).status()).toBe(204)
  expect((await send('https://elsewhere.example.test')).status()).toBe(204)

  await page.reload()
  await page.getByRole('combobox', { name: 'Site' }).click()
  await page.getByRole('option', { name: `Shop ${stamp}` }).click()
  await expect(page.getByTestId('analytics-views')).toHaveText('1')
  await expect(page.getByTestId('analytics-pages')).toContainText('/products')
})
