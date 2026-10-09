import { expect, test } from '@playwright/test'
import { setUpContactForm } from '../helpers'

test('sets opening hours, and sees and cancels a booking', async ({ page }) => {
  // Email must be set up before the plugin can be switched on.
  await setUpContactForm(page.request)
  expect((await page.request.put('/api/plugin-catalog/appointments/enabled', { data: { enabled: true } })).ok()).toBe(true)

  await page.goto('/plugins/appointments/appointments')
  await page.getByRole('tab', { name: 'Opening hours' }).click()
  const editor = page.getByTestId('calendar-editor')
  // Open every day, default 09:00–17:00.
  for (let day = 0; day < 7; day++) {
    const row = editor.getByTestId(`calendar-day-${day}`)
    if (await row.locator('input[type="time"]').count() === 0) await row.getByRole('button', { name: /Add opening hours/ }).click()
  }
  await expect(editor.getByLabel('Monday opens')).toHaveValue('09:00')
  await editor.getByLabel('Book at least … minutes ahead').fill('0')
  await page.getByRole('button', { name: 'Save opening hours' }).click()
  await expect(page.getByText('Opening hours saved').first()).toBeVisible()

  // A visitor books the first free time (the public route the site's block uses).
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
  const later = new Date(Date.now() + 8 * 86_400_000).toISOString().slice(0, 10)
  const { slots } = await (await page.request.get(`/api/visitor/appointments/slots?from=${tomorrow}&to=${later}`)).json() as { slots: { start: string }[] }
  const name = `Ann ${Date.now()}`
  const start = slots[0]!.start
  const booked = await page.request.post('/api/visitor/appointments/book', { data: { start, name, email: 'ann@example.test', elapsedMs: 9000 } })
  expect(booked.ok()).toBe(true)

  await page.getByRole('tab', { name: 'Upcoming' }).click()
  await page.reload()
  const row = page.getByTestId('appointment').filter({ hasText: name })
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel appointment' }).click()
  await expect(page.getByText('Appointment canceled').first()).toBeVisible()
  await expect(row).toHaveCount(0)
})
