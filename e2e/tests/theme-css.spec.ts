import { expect, test } from '@playwright/test'

test('an admin writes custom CSS on the Theme screen', async ({ page }) => {
  await page.goto('/theme')
  const field = page.getByRole('textbox', { name: 'CSS' })
  await field.fill('.site-header { border-bottom: 2px solid var(--color-primary); }')
  await page.getByRole('button', { name: 'Save CSS' }).click()
  await expect(page.getByText('Custom CSS saved').first()).toBeVisible()
  expect((await (await page.request.get('/api/theme/css')).json()).css).toContain('.site-header')

  // It can never close its style element on the site.
  await field.fill('a{}</style><script>alert(1)</script>')
  await page.getByRole('button', { name: 'Save CSS' }).click()
  await expect(page.getByText('Must not contain </style')).toBeVisible()
  expect((await page.request.put('/api/theme/css', { data: { css: '' } })).ok()).toBe(true)
})
