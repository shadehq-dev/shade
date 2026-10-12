import { expect, test } from '@playwright/test'

test.describe('admin language', () => {
  // A fresh browser context per test, so the language cookie never leaks into other tests.
  test('follows the browser, and each editor can switch it', async ({ browser }) => {
    const context = await browser.newContext({ storageState: '.auth/admin.json', locale: 'nl-NL' })
    const page = await context.newPage()

    await page.goto('/pages')
    await expect(page.getByRole('link', { name: 'Pagina\'s' })).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('lang', 'nl')

    await page.getByRole('button', { name: 'Test Admin' }).click()
    await page.getByRole('menuitem', { name: 'Taal' }).click()
    await page.getByRole('menuitemcheckbox', { name: 'English' }).click()
    await expect(page.getByRole('link', { name: 'Pages' })).toBeVisible()
    // Saved on the account too, so emails to this editor are in English (decision 0019).
    await expect.poll(async () => (await (await page.request.get('/api/auth/me')).json()).locale).toBe('en')

    await page.reload()
    await expect(page.getByRole('link', { name: 'Pages' })).toBeVisible()
    await context.close()
  })
})
