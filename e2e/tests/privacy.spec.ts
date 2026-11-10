import { expect, test } from '../test.ts'

test('an admin looks up, downloads and deletes the personal data of one person', async ({ page }) => {
  // A form submission with the person's address, through the public route.
  const email = `privacy-${Date.now()}@example.test`
  const created = await (await page.request.post('/api/collections/forms', { data: { data: {
    title: `Privacy ${Date.now()}`,
    fields: [{ label: 'Naam', type: 'text', required: true }, { label: 'E-mail', type: 'email', required: true }],
    submitLabel: 'Verstuur',
    successMessage: 'Dank je!'
  } } })).json() as { id: string }
  expect((await page.request.post(`/api/collections/forms/${created.id}/publish`, { data: {} })).ok()).toBe(true)
  expect((await page.request.post(`/api/v1/user/forms/${created.id}/submit`, {
    data: { values: { f0: 'Ann', f1: email }, elapsedMs: 9000 },
    // Its own address: the forms tests use up the default one's submissions (five in ten minutes).
    headers: { 'x-forwarded-for': '203.0.113.72' }
  })).ok()).toBe(true)

  await page.goto('/privacy')
  await page.getByRole('textbox', { name: 'Email address' }).fill(email.toUpperCase())
  await page.getByRole('button', { name: 'Look up' }).click()
  await expect(page.getByText('Form submissions: 1')).toBeVisible()

  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download (JSON)' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe(`personal-data-${email}.json`)

  await page.getByRole('button', { name: 'Delete everything that may go' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('Deleted 1 record', { exact: true }).first()).toBeVisible()
  await expect(page.getByText(`Nothing is kept about ${email}.`)).toBeVisible()
})
