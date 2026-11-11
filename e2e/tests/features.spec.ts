import { expect, test } from '../test.ts'
import { expectAccessible } from '../a11y.ts'

/*
 * The switch per optional feature (decision 0032 point 5): an admin switches Forms off on the Settings screen, after a
 * question about what stops. Its sidebar entry and screen go, and its routes answer 404; the data stays, and switching it
 * on again brings everything back.
 */
test('switches forms off and on from the Settings screen: the inbox goes, /api/forms answers 404, the data stays', async ({ page }) => {
  const stamp = Date.now()
  const created = await (await page.request.post('/api/collections/forms', { data: { data: {
    title: `Switch ${stamp}`,
    fields: [{ label: 'Naam', type: 'text', required: true }],
    submitLabel: 'Verstuur',
    successMessage: 'Dank je!'
  } } })).json() as { id: string }
  expect((await page.request.post(`/api/collections/forms/${created.id}/publish`, { data: {} })).ok()).toBe(true)
  const submit = () => page.request.post(`/api/v1/user/forms/${created.id}/submit`, {
    data: { values: { f0: 'Ann' }, elapsedMs: 9000 },
    headers: { 'x-forwarded-for': '203.0.113.81' }
  })
  expect((await submit()).ok()).toBe(true)

  try {
    await page.goto('/')
    await expect(page.getByRole('link', { name: /Form submissions/ }).first()).toBeVisible()
    await page.goto('/settings#features')
    const card = page.getByTestId('feature-switches')
    await expect(card.getByRole('switch')).toHaveCount(8)
    await expectAccessible(page)
    const forms = card.getByRole('switch', { name: 'Forms' })
    await expect(forms).toBeChecked()

    // Asked first: what stops, and that the data stays. Cancelling changes nothing.
    await forms.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Switch off Forms?')
    await expect(dialog).toContainText('Nothing is deleted')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(forms).toBeChecked()
    expect((await page.request.get('/api/forms/submissions/unread-count')).status()).toBe(200)

    await forms.click()
    await page.getByRole('dialog').getByRole('button', { name: 'Switch off' }).click()
    await expect(page.getByText('Forms is off').first()).toBeVisible()
    await expect(forms).not.toBeChecked()
    await page.goto('/')
    await expect(page.getByRole('link', { name: 'Media' }).first()).toBeVisible()
    await expect(page.getByRole('link', { name: /Form submissions/ })).toHaveCount(0)
    expect((await page.request.get('/api/forms/submissions/unread-count')).status()).toBe(404)
    expect((await submit()).status()).toBe(404)
    await page.goto('/form-submissions')
    await expect(page.getByText('This part of SHADE is switched off.')).toBeVisible()

    // On again: the screen, the routes and the submissions are back.
    await page.goto('/settings#features')
    await page.getByTestId('feature-switches').getByRole('switch', { name: 'Forms' }).click()
    await expect(page.getByText('Forms is on').first()).toBeVisible()
    await page.goto('/')
    await expect(page.getByRole('link', { name: /Form submissions/ }).first()).toBeVisible()
    expect((await page.request.get('/api/forms/submissions/unread-count')).status()).toBe(200)
    await page.goto(`/form-submissions?form=${created.id}`)
    await expect(page.getByText('Ann').first()).toBeVisible()
  } finally {
    await page.request.put('/api/settings/features/forms', { data: { enabled: true } })
  }
})

test('refuses to switch off a feature SHADE needs, and keeps the audit of a switch', async ({ page }) => {
  const refused = await page.request.put('/api/settings/features/audit', { data: { enabled: false } })
  expect(refused.status()).toBe(422)
  expect((await page.request.put('/api/settings/features/nothing', { data: { enabled: false } })).status()).toBe(404)
  try {
    expect((await page.request.put('/api/settings/features/live', { data: { enabled: false } })).ok()).toBe(true)
    const audit = await (await page.request.get('/api/audit?action=features.disable')).json() as { items: { action: string, targetId: string }[] }
    expect(audit.items.some(entry => entry.action === 'features.disable' && entry.targetId === 'live')).toBe(true)
  } finally {
    await page.request.put('/api/settings/features/live', { data: { enabled: true } })
  }
})
