import { expect, test } from '../test.ts'
import { e2eAuthFile } from '../servers.ts'

test.describe('admin language', () => {
  // A fresh browser context per test, so the language cookie never leaks into other tests.
  test('follows the browser, and each editor can switch it', async ({ browser }) => {
    const context = await browser.newContext({ storageState: e2eAuthFile(test.info().parallelIndex), locale: 'nl-NL' })
    const page = await context.newPage()

    await page.goto('/media')
    await expect(page.getByTestId('work-nav').getByRole('link', { name: 'AI-wijzigingen' })).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('lang', 'nl')

    await page.getByRole('button', { name: 'Test Admin' }).click()
    await page.getByRole('menuitem', { name: 'Taal' }).click()
    await page.getByRole('menuitemcheckbox', { name: 'English' }).click()
    await expect(page.getByTestId('work-nav').getByRole('link', { name: 'AI changes' })).toBeVisible()
    // Saved on the account too, so emails to this editor are in English (decision 0017).
    await expect.poll(async () => (await (await page.request.get('/api/auth/me')).json()).locale).toBe('en')

    await page.reload()
    await expect(page.getByTestId('work-nav').getByRole('link', { name: 'AI changes' })).toBeVisible()
    await context.close()
  })

  test('shows API messages in Dutch on a Dutch admin', async ({ browser }) => {
    // A message from the API: a wrong password, signed out.
    const signedOut = await browser.newContext({ storageState: { cookies: [], origins: [] }, locale: 'nl-NL' })
    const login = await signedOut.newPage()
    await login.goto('/login')
    await login.getByLabel('E-mail').fill('nobody@shade.test')
    await login.getByLabel('Wachtwoord').fill('niet-het-goede-wachtwoord')
    await login.getByRole('button', { name: 'Inloggen', exact: true }).click()
    await expect(login.getByText('E-mailadres of wachtwoord klopt niet')).toBeVisible()
    await signedOut.close()
  })
})
