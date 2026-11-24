import { expect, test } from '../test.ts'
import { signIn } from '../helpers.ts'
import { expectAccessible } from '../a11y.ts'

test.describe('login', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('sends a signed-out visitor to the login page', async ({ page }) => {
    await page.goto('/media')
    await expect(page).toHaveURL(/\/login/)
    await expect(page.getByRole('heading', { name: 'Sign in to SHADE' })).toBeVisible()
    // The logo, from the admin's brand folder (TRADEMARKS.md), loads.
    const logo = page.getByRole('img', { name: 'SHADE' })
    await expect(logo).toHaveAttribute('src', /^\/brand\/shade-logo-(ink|white)\.svg$/)
    await expect.poll(() => logo.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
    // The sign-in screen meets WCAG 2.1 AA (decision 0016 point 10).
    await expectAccessible(page)
  })

  test('says nothing about a field only focused, and asks for what is missing in plain words on submit', async ({ page }) => {
    await page.goto('/login')
    const email = page.getByLabel('Email')
    await email.focus()
    await page.getByLabel('Password').focus()
    await page.getByRole('heading', { name: 'Sign in to SHADE' }).click()
    await expect(page.getByText('Required')).toHaveCount(0)

    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page.getByText('Required')).toHaveCount(2)
    await expect(page.getByText(/expected string|received undefined/)).toHaveCount(0)
    await expect(page).toHaveURL(/\/login/)
    // With what is missing said beside each field, still WCAG 2.1 AA.
    await expectAccessible(page)

    // Typing a wrong address, then leaving the field, is still checked at once; emptying it again asks for it.
    await email.fill('not-an-address')
    await email.blur()
    await expect(page.getByText('Invalid email address')).toBeVisible()
    await email.fill('')
    await expect(page.getByText('Invalid email address')).toHaveCount(0)
    await expect(page.getByText('Required')).toHaveCount(2)
  })

  test('rejects a wrong password', async ({ page }) => {
    await signIn(page, process.env.E2E_ADMIN_EMAIL!, 'not-the-password', { stays: true })
    await expect(page.getByText('Invalid email or password')).toBeVisible()
    await expect(page).toHaveURL(/\/login/)
    await expectAccessible(page)
  })

  test('offers the identity providers the operator set, goes to the one chosen, and says once when it refused (decision 0006 point 18)', async ({ page }) => {
    // The test instance has none set: the API's answers stand in for an instance with Keycloak, editors made to use it.
    // The sign-in itself, through to Better Auth's callback, is apps/api/test/flows/team-oidc.test.ts.
    await page.route('**/api/auth/providers', route => route.fulfill({ json: { providers: ['keycloak'], required: true } }))
    await page.route('**/api/auth/oidc/keycloak', route => route.fulfill({ json: { url: '/login?error=access_denied' } }))
    await page.goto('/login')
    await expect(page.getByText('Editors sign in through your organisation\'s account.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
    await expectAccessible(page)

    await page.getByRole('button', { name: 'Sign in with your organisation\'s account' }).click()
    await expect(page).toHaveURL(/\/login\?error=access_denied/)
    await expect(page.getByText('Signing in through your organisation\'s account did not work.')).toBeVisible()
    await expectAccessible(page)
  })
})
