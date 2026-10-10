import { expect, test } from '@playwright/test'
import { setUpContactForm } from '../helpers'

test('switches the shop on and keeps stock', async ({ page }) => {
  // The shop needs payments and email; a made-up Mollie test key (nothing calls Mollie here).
  await setUpContactForm(page.request)
  expect((await page.request.put('/api/payments/settings', { data: { provider: 'mollie', mollieApiKey: `test_${'x'.repeat(30)}` } })).ok()).toBe(true)
  expect((await page.request.put('/api/plugin-catalog/commerce/enabled', { data: { enabled: true } })).ok()).toBe(true)

  // A product with tracked stock, published.
  const sku = `MUG-${Date.now()}`
  const product = await (await page.request.post('/api/collections/commerce-products', { data: { data: {
    title: `Mok ${sku}`,
    slug: sku.toLowerCase(),
    variants: [{ sku, label: '', priceCents: 1250, trackStock: true }]
  } } })).json() as { id: string }
  expect((await page.request.post(`/api/collections/commerce-products/${product.id}/publish`, { data: {} })).ok()).toBe(true)

  await page.goto('/plugins/commerce/orders')
  await expect(page.getByRole('table')).toBeVisible()
  await page.getByRole('tab', { name: 'Stock' }).click()
  const amount = page.getByTestId('commerce-stock').getByLabel(`In stock: ${sku}`)
  await amount.fill('5')
  await amount.press('Enter')
  await page.getByRole('button', { name: `Save stock of ${sku}` }).click()
  await expect(page.getByText('Stock saved').first()).toBeVisible()
  const levels = await (await page.request.get('/api/plugins/commerce/stock-levels')).json() as { sku: string, onHand: number }[]
  expect(levels.find(level => level.sku === sku)?.onHand).toBe(5)
})
