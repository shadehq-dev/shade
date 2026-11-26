import { expect, test } from '../test.ts'
import { expectAccessible } from '../a11y.ts'

/*
 * VAT (decision 0002 point 21.6): an admin sets a rate of the business's own per EU country, from now or from a date,
 * and back to the default; switches the VIES check on and off; and reads the One-Stop-Shop report of a quarter. The
 * rules are tested in `shade/test/business/tax/`; a plugin's part of the report in its own tests (commerce's invoices).
 */
test('sets a VAT rate of the business’s own, from now or from a date, and back to the default', async ({ page }) => {
  // Other specs may have set rates: start from the defaults.
  for (const country of ['DE']) {
    await page.request.put('/api/tax/rates', { data: { country, kind: 'standard', rate: null, pending: null } })
  }
  await page.goto('/vat-rates')
  await expect(page.getByRole('heading', { name: 'VAT rates' }).first()).toBeVisible()
  const section = page.getByTestId('tax-rates')
  await expect(section).toContainText('The defaults are as of')
  const germany = section.getByTestId('tax-vat-DE-standard')
  await expect(germany.getByRole('button')).toHaveText('19%')
  // All 27 EU countries.
  await expect(section.getByTestId('tax-vat-CZ-reduced').getByRole('button')).toHaveText('12%')

  // A rate of its own from now: the default shows beside it.
  await germany.getByRole('button', { name: 'Standard rate of Germany' }).click()
  const form = page.getByTestId('tax-vat-form')
  await form.getByRole('spinbutton').fill('20')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('VAT rate saved').first()).toBeVisible()
  await expect(germany.getByRole('button')).toHaveText('20%')
  await expect(germany).toContainText('Default 19%')

  // A rate from a later date waits, shown with its date.
  await germany.getByRole('button').click()
  await form.getByRole('spinbutton').fill('21.5')
  await form.getByText('From a date').click()
  await form.getByLabel('Start date').fill('2099-07-01')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(germany).toContainText('21.5% from 1 Jul 2099')
  await expect(germany.getByRole('button')).toHaveText('20%')

  // Back to the default, and the pending rate taken away.
  await germany.getByRole('button').click()
  await form.getByRole('button', { name: 'Back to the default (19%)' }).click()
  await expect(page.getByText('Back to the default rate').first()).toBeVisible()
  await germany.getByRole('button').click()
  await form.getByRole('button', { name: 'Remove the pending rate' }).click()
  await expect(germany.getByRole('button')).toHaveText('19%')
  await expect(germany).not.toContainText('Default')
  await expect(germany).not.toContainText('2099')
  await expectAccessible(page)
})

test('switches the VIES check on and off, and shows an empty One-Stop-Shop quarter', async ({ page }) => {
  await page.request.put('/api/tax/vies', { data: { vies: false } })
  await page.goto('/vat-rates')
  const vies = page.getByTestId('tax-vies').getByRole('switch', { name: 'Check VAT numbers in VIES' })
  await expect(vies).not.toBeChecked()
  await vies.click()
  await expect(page.getByText('VAT numbers are checked in VIES').first()).toBeVisible()
  await expect(vies).toBeChecked()
  await vies.click()
  await expect(vies).not.toBeChecked()

  // No plugin feeds the report in core's suite: the quarter is empty, and there is nothing to download.
  const oss = page.getByTestId('tax-oss')
  await expect(oss).toContainText('Nothing was charged at another EU country\'s VAT in this quarter.')
  await expect(oss.getByRole('link', { name: 'Download (CSV)' }).or(oss.getByRole('button', { name: 'Download (CSV)' }))).toBeDisabled()
  const csv = await page.request.get('/api/tax/oss?quarter=2026-Q4&format=csv')
  expect(await csv.text()).toBe('country,rate,taxable,vat\r\n')
})
