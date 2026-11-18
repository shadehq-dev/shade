import { expect, test } from '../test.ts'
import { withHiddenEnglish } from '../helpers.ts'

test('adds a language that is being prepared', async ({ page }) => {
  await page.goto('/settings')
  await expect(page.getByText('Only the default language.')).toBeVisible()
  await page.getByRole('button', { name: 'Add language' }).click()
  await page.getByLabel('Language code').fill('en')
  // Each card saves on its own (UI review 5e): the Languages card's Save.
  await page.getByTestId('settings-save-languages').click()
  await expect(page.getByText('Saved', { exact: false }).first()).toBeVisible()

  await page.reload()
  await expect(page.getByLabel('Language code')).toHaveValue('en')
  await expect(page.getByText('Being prepared', { exact: true })).toBeVisible()
  const languages = await (await page.request.get('/api/languages')).json()
  expect(languages).toEqual({ default: 'nl', others: [{ code: 'en', visible: false }] })
})

test('translates a singleton into another language', async ({ page }) => {
  await withHiddenEnglish(page.request)
  // Dutch text to translate: empty text is not missing, so a fresh menu shows no warning. The entry-probe fixture's
  // menu.
  const dutch = `Voorbeeld ${Date.now()}`
  const footer = await (await page.request.get('/api/collections/entry-probe-menu/singleton')).json() as { id: string, data: Record<string, unknown>, meta: { latestVersionId: string | null } }
  const saved = await page.request.put(`/api/collections/entry-probe-menu/${footer.id}`, { data: { data: { ...footer.data, note: dutch }, baseVersionId: footer.meta.latestVersionId } })
  expect(saved.ok()).toBe(true)

  await page.goto('/collections/entry-probe-menu')
  const copyright = page.getByRole('textbox', { name: 'Note' })
  await expect(copyright).toHaveValue(dutch)

  await page.getByRole('combobox', { name: 'Language' }).click()
  await page.getByRole('option', { name: 'English (hidden)' }).click()
  await expect(page).toHaveURL(/language=en/)
  // Nothing is translated yet: the Dutch text shows, with a warning.
  await expect(page.getByText('not translated into English yet')).toBeVisible()
  await expect(copyright).toHaveValue(dutch)

  await copyright.fill('Sky, in English')
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled()

  await page.reload()
  await expect(copyright).toHaveValue('Sky, in English')

  // The Dutch text is untouched.
  await page.getByRole('combobox', { name: 'Language' }).click()
  await page.getByRole('option', { name: 'Dutch' }).click()
  await expect(page).not.toHaveURL(/language=/)
  await expect(copyright).toHaveValue(dutch)
})
