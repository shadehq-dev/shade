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

  // Settings is in the settings area: its menu leads elsewhere (navigation rework N1).
  const team = page.getByTestId('settings-nav').getByRole('link', { name: 'Team', exact: true })
  await team.click()
  const dialog = page.getByRole('dialog', { name: 'Leave without saving?' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Keep editing' }).click()
  await expect(page).toHaveURL(/\/settings$/)
  await expect(name).toHaveValue(`${before} (changed)`)

  // Back as it was: nothing to ask about.
  await name.fill(before)
  await team.click()
  await expect(page).toHaveURL(/\/team$/)
})

// Another page of the same route (entry 1 to entry 2: a link from a relation, a module panel) is a move too.
test('an entry asks before another entry of the same route replaces it', async ({ page }) => {
  const stamp = Date.now()
  const make = async (title: string, slug: string) => ((await (await page.request.post('/api/collections/entry-probe-posts', { data: { data: { title, slug } } })).json()) as { id: string }).id
  const first = await make(`Eerste ${stamp}`, `eerste-${stamp}`)
  const second = await make(`Tweede ${stamp}`, `tweede-${stamp}`)
  await page.goto(`/collections/entry-probe-posts/${first}`)
  const title = page.getByRole('textbox', { name: /^Title/ })
  await expect(title).toHaveValue(`Eerste ${stamp}`)
  await title.fill(`Eerste ${stamp} (changed)`)

  // A move inside the app, as a link does it; not awaited, since it waits for the answer to the question.
  const go = (id: string) => page.evaluate((path) => {
    const app = (window as unknown as { useNuxtApp: () => { $router: { push: (to: string) => Promise<unknown> } } }).useNuxtApp()
    void app.$router.push(path)
  }, `/collections/entry-probe-posts/${id}`)

  await go(second)
  const dialog = page.getByRole('dialog', { name: 'Leave without saving?' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Keep editing' }).click()
  await expect(page).toHaveURL(new RegExp(`/${first}$`))
  await expect(title).toHaveValue(`Eerste ${stamp} (changed)`)

  await go(second)
  await page.getByRole('dialog', { name: 'Leave without saving?' }).getByRole('button', { name: 'Discard changes' }).click()
  await expect(page).toHaveURL(new RegExp(`/${second}$`))
  await expect(title).toHaveValue(`Tweede ${stamp}`)
})
