import { expect, test } from '@playwright/test'

test('reads, downloads and deletes form submissions', async ({ page }) => {
  // A form, built and published through the collection API, and a visitor's submission through the public route.
  const title = `Inschrijving ${Date.now()}`
  const created = await (await page.request.post('/api/collections/forms', { data: { data: {
    title,
    fields: [{ label: 'Naam', type: 'text', required: true }, { label: 'E-mail', type: 'email', required: true }],
    submitLabel: 'Verstuur',
    successMessage: 'Dank je!'
  } } })).json() as { id: string }
  expect((await page.request.post(`/api/collections/forms/${created.id}/publish`, { data: {} })).ok()).toBe(true)
  const sent = await page.request.post(`/api/v1/visitor/forms/${created.id}/submit`, { data: { values: { f0: 'Ann', f1: 'ann@example.test' }, elapsedMs: 9000 } })
  expect(sent.ok()).toBe(true)

  await page.goto(`/form-submissions?form=${created.id}`)
  const row = page.getByRole('row', { name: /ann@example\.test/ })
  await expect(row).toContainText('Ann')
  await expect(page.getByRole('link', { name: 'Download CSV' })).toHaveAttribute('href', `/api/forms/${created.id}/submissions.csv`)
  const csv = await (await page.request.get(`/api/forms/${created.id}/submissions.csv`)).text()
  expect(csv).toContain('Sent,Naam,E-mail')

  // The inbox (decision 0025): new until read, counted in the sidebar, answered by email.
  await expect(row.getByText('New', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: /Form submissions/ })).toContainText(/\d/)
  await expect(row.getByRole('link', { name: 'Reply by email' })).toHaveAttribute('href', /^mailto:ann%40example\.test\?subject=Re%3A%20/)
  await row.getByRole('button', { name: 'Mark as read' }).click()
  await expect(row.getByText('New', { exact: true })).toHaveCount(0)
  await row.getByRole('button', { name: 'Mark as unread' }).click()
  await expect(row.getByText('New', { exact: true })).toBeVisible()

  await row.getByRole('button', { name: 'Delete this submission' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('Submission deleted').first()).toBeVisible()
  await expect(row).toHaveCount(0)
})

test('shows a field only when it applies, and lets a draft have fewer items than publishing needs', async ({ page }) => {
  const created = await (await page.request.post('/api/collections/forms', { data: { data: {
    title: `Vragen ${Date.now()}`, fields: [{ label: 'Vraag', type: 'text' }]
  } } })).json() as { id: string }
  await page.goto(`/collections/forms/${created.id}`)
  await page.getByRole('button', { name: 'Vraag', exact: true }).click()
  // Choices only matter for a choice (showIf in an entry form's repeater item).
  await expect(page.getByLabel('Choices')).toHaveCount(0)
  await page.getByRole('combobox', { name: 'Type' }).click()
  await page.getByRole('option', { name: 'Choice', exact: true }).click()
  await expect(page.getByLabel('Choices')).toBeVisible()

  // The repeater needs one field to publish, but a draft may have none for a moment.
  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(page.getByText('At least 1 needed before publishing.')).toBeVisible()
})
