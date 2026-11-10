import { withHiddenEnglish } from '../helpers.ts'
import { expect, test } from '../test.ts'

// Screens with a form ask before leaving changes that are not saved (frontend plan step 5).
test('settings ask before leaving unsaved changes', async ({ page, request }) => {
  // With a second language its translation fields render too; untouched, they are no change.
  await withHiddenEnglish(request)
  await page.goto('/settings')
  const name = page.getByLabel('Site name').first()
  // The settings load after the screen: read the name once it is there, or "back as it was" compares with an empty
  // field when the machine is busy.
  await expect(name).not.toHaveValue('')
  const before = await name.inputValue()
  await name.fill(`${before} (changed)`)

  await page.getByRole('link', { name: 'Media', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Leave without saving?' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Keep editing' }).click()
  await expect(page).toHaveURL(/\/settings$/)
  await expect(name).toHaveValue(`${before} (changed)`)

  // Back as it was: nothing to ask about.
  await name.fill(before)
  await page.getByRole('link', { name: 'Media', exact: true }).click()
  await expect(page).toHaveURL(/\/media$/)
})
