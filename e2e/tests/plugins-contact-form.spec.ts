import { expect, test } from '@playwright/test'
import { setUpContactForm } from '../helpers'

test('a message from a visitor arrives in the inbox and can be read', async ({ page }) => {
  await setUpContactForm(page.request)
  const on = await page.request.put('/api/plugin-catalog/contact-form/enabled', { data: { enabled: true } })
  expect(on.ok()).toBe(true)

  // A visitor posts the form (the public route; a person takes a few seconds to fill it in).
  const stamp = Date.now()
  const posted = await page.request.post('/api/visitor/contact-form/submit', {
    data: { name: `Ann ${stamp}`, email: 'ann@example.test', message: 'Zijn jullie zaterdag open?', elapsedMs: 9000 }
  })
  expect(posted.ok()).toBe(true)

  await page.goto('/plugins/contact-form/inbox')
  const item = page.getByRole('button', { name: new RegExp(`Ann ${stamp}`) })
  await expect(item).toBeVisible()
  await expect(item.getByLabel('Unread')).toBeVisible()
  // The sidebar shows how many are unread.
  await expect(page.getByRole('link', { name: /Inbox/ })).toContainText(/\d/)

  await item.click()
  await expect(page.getByTestId('contact-message')).toContainText('Zijn jullie zaterdag open?')
  await expect(item.getByLabel('Unread')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Reply' })).toHaveAttribute('href', /^mailto:ann%40example\.test/)

  await page.getByRole('button', { name: 'Mark unread' }).click()
  await expect(item.getByLabel('Unread')).toBeVisible()
})
