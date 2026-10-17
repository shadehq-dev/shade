import { expect, test } from '../test'

// Screens with a form ask before leaving changes that are not saved (frontend plan step 5).
test('settings ask before leaving unsaved changes', async ({ page }) => {
  await page.goto('/settings')
  const name = page.getByLabel('Site name').first()
  const before = await name.inputValue()
  await name.fill(`${before} (changed)`)

  await page.getByRole('link', { name: 'Pages', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Leave without saving?' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(page).toHaveURL(/\/settings$/)
  await expect(name).toHaveValue(`${before} (changed)`)

  // Back as it was: nothing to ask about.
  await name.fill(before)
  await page.getByRole('link', { name: 'Pages', exact: true }).click()
  await expect(page).toHaveURL(/\/pages$/)
})
