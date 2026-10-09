import { expect, test } from '@playwright/test'

test('switches the contact form plugin on and off', async ({ page }) => {
  const sidebar = page.getByRole('navigation').first()
  const inbox = page.getByRole('link', { name: 'Inbox' })

  // Off until an admin switches it on: no sidebar entry, its routes answer 404.
  await page.goto('/plugins')
  const card = page.getByTestId('plugin-contact-form')
  await expect(card.getByText('Off', { exact: true })).toBeVisible()
  await expect(inbox).toHaveCount(0)
  expect((await page.request.get('/api/plugins/contact-form/submissions/unread-count')).status()).toBe(404)

  await card.getByRole('switch', { name: 'Contact form on' }).click()
  await expect(card.getByText('On', { exact: true })).toBeVisible()
  await expect(sidebar.getByRole('link', { name: 'Inbox' })).toBeVisible()
  // The route is reachable now (the contact form's services themselves arrive in roadmap step 13).
  expect((await page.request.get('/api/plugins/contact-form/submissions/unread-count')).status()).not.toBe(404)

  // Switching off shows what it affects first; nothing is stored yet, so no name to type.
  await card.getByRole('switch', { name: 'Contact form on' }).click()
  const dialog = page.getByRole('dialog', { name: 'Switch Contact form off?' })
  await expect(dialog.getByTestId('plugin-impact')).toBeVisible()
  await expect(dialog.getByRole('heading', { name: 'Its data is kept' })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Switch off' }).click()
  await expect(card.getByText('Off', { exact: true })).toBeVisible()
  await expect(inbox).toHaveCount(0)
  expect((await page.request.get('/api/plugins/contact-form/submissions/unread-count')).status()).toBe(404)
})
