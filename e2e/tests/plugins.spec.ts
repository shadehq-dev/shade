import { expect, test } from '@playwright/test'
import { setUpContactForm } from '../helpers'

test('switches the contact form plugin on and off', async ({ page }) => {
  const sidebar = page.getByRole('navigation').first()
  const inbox = page.getByRole('link', { name: 'Inbox' })

  await setUpContactForm(page.request)
  // Start from off, whatever earlier tests did.
  await page.request.post('/api/plugin-catalog/contact-form/turn-off', { data: { confirm: 'contact-form' } })

  // Off until an admin switches it on: no sidebar entry, its routes answer 404.
  await page.goto('/plugins')
  const card = page.getByTestId('plugin-contact-form')
  await expect(card.getByRole('switch', { name: 'Contact form on' })).not.toBeChecked()
  await expect(inbox).toHaveCount(0)
  expect((await page.request.get('/api/plugins/contact-form/submissions/unread-count')).status()).toBe(404)

  await card.getByRole('switch', { name: 'Contact form on' }).click()
  await expect(card.getByText('On', { exact: true })).toBeVisible()
  await expect(sidebar.getByRole('link', { name: /Inbox/ })).toBeVisible()
  expect((await page.request.get('/api/plugins/contact-form/submissions/unread-count')).status()).toBe(200)
  await page.request.post('/api/visitor/contact-form/submit', { data: { name: 'Ann', email: 'ann@example.test', message: 'Hallo', elapsedMs: 9000 } })

  // Switching off shows what it affects first; it holds a message now, so its name must be typed.
  await card.getByRole('switch', { name: 'Contact form on' }).click()
  const dialog = page.getByRole('dialog', { name: 'Switch Contact form off?' })
  await expect(dialog.getByTestId('plugin-impact')).toBeVisible()
  await expect(dialog.getByRole('heading', { name: 'Its data is kept' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Switch off' })).toBeDisabled()
  await dialog.getByLabel('Type contact-form to confirm').fill('contact-form')
  await dialog.getByRole('button', { name: 'Switch off' }).click()
  await expect(card.getByText('Off, data kept', { exact: true })).toBeVisible()
  await expect(inbox).toHaveCount(0)
  expect((await page.request.get('/api/plugins/contact-form/submissions/unread-count')).status()).toBe(404)
})
