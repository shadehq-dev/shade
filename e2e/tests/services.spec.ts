import { randomUUID } from 'node:crypto'
import { expect, test } from '../test'
import { toasts } from '../helpers'

/*
 * The Services screen (decision 0024; shade-host plan step H2): an admin pastes a service's declaration, reviews what
 * it asks for, signs in again with the password and a passkey (Chromium's virtual authenticator), types its name and
 * approves it; the token, shown once, reads the content API as the service; on the host (a stand-in for shade-host,
 * fake-host.ts) it is started and stopped; revoking takes the token away and the service off the host.
 */

/** Contexts made with `browser.newContext` inherit the project's admin session; these start signed out. */
const SIGNED_OUT = { cookies: [], origins: [] }

test('approves a service after signing in again with a passkey, shows its token once, and revokes it (decision 0024)', async ({ page, browser }) => {
  // A whole approval, from a new account's passkey to the revocation: longer than 30 seconds on a CI runner.
  test.slow()
  const name = `model-${randomUUID().slice(0, 8)}`
  const declaration = {
    name,
    description: 'A Python model that tags images',
    image: `ghcr.io/acme/model@sha256:${'b'.repeat(64)}`,
    limits: { cpus: 1, memoryMb: 512, diskMb: 1024 },
    ports: [8080],
    capabilities: { network: { hosts: ['api.example.com'] }, uses: ['content.read', 'media.read'] }
  }
  // A fresh admin, signed in in a browser of their own with a passkey authenticator.
  const email = `services-${randomUUID().slice(0, 8)}@shade.test`
  const password = `pw-${randomUUID()}`
  expect((await page.request.post('/api/team', { data: { email, name: 'Services Admin', role: 'admin', password } })).ok()).toBe(true)
  const context = await browser.newContext({ locale: 'en-GB', storageState: SIGNED_OUT })
  const admin = await context.newPage()
  const cdp = await context.newCDPSession(admin)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true }
  })
  try {
    await admin.goto('/login')
    await admin.getByLabel('Email').fill(email)
    await admin.getByLabel('Password').fill(password)
    await admin.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(admin).not.toHaveURL(/\/login/)

    await admin.goto('/services')
    await expect(admin.getByTestId('services-list')).toBeVisible()

    // A declaration that is not one: each problem listed, nothing added.
    await admin.getByTestId('services-add').click()
    const field = admin.getByTestId('services-declaration')
    await field.fill('{ not json')
    await admin.getByTestId('services-register').click()
    await expect(admin.getByTestId('services-problems')).toContainText('This is not valid JSON.')
    await field.fill(JSON.stringify({ ...declaration, capabilities: { uses: ['team.manage'] } }))
    await admin.getByTestId('services-register').click()
    await expect(admin.getByTestId('services-problems')).toContainText('"team.manage" stays with admins: a service can never be given it')

    // Pasted: it waits for approval.
    await field.fill(JSON.stringify(declaration, null, 2))
    await admin.getByTestId('services-register').click()
    await expect(toasts(admin).getByText(`${name} is waiting for approval.`, { exact: true })).toBeVisible()
    const list = admin.getByTestId('services-list')
    const row = list.getByRole('row').filter({ hasText: name })
    await expect(row).toContainText('Waiting for approval')
    await expect(row).toContainText('content.read, media.read')

    // Without two-factor or a passkey, the dialog says to set one up before it asks anything.
    await admin.getByTestId(`service-review-${name}`).click()
    const dialog = admin.getByRole('dialog')
    await expect(dialog.getByTestId('service-approval-needs-second-factor')).toContainText('Set up two-factor or a passkey on your account page before you approve a service.')
    await expect(dialog.getByTestId('service-approval-password')).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Cancel' }).click()

    // A passkey on the account page.
    await admin.goto('/account')
    await admin.getByPlaceholder('Name, for example "Work laptop"').fill('Services key')
    await admin.getByRole('button', { name: 'Add passkey' }).click()
    await expect(admin.getByText('Services key')).toBeVisible()

    // Review: what it asks for; then the password, the passkey and the name.
    await admin.goto('/services')
    await admin.getByTestId(`service-review-${name}`).click()
    const review = admin.getByTestId('service-approval')
    await expect(review).toContainText('Approving gives this service a token of its own')
    await expect(review.getByTestId('service-approval-declaration')).toContainText('api.example.com')
    await expect(review.getByTestId('service-approval-uses')).toContainText('content.read')
    const confirm = admin.getByTestId('service-approval-confirm')
    await review.getByTestId('service-approval-password').fill(password)
    await expect(confirm).toBeDisabled()
    await review.getByTestId('service-approval-name').fill(name)
    await expect(confirm).toBeEnabled()
    await confirm.click()

    // The token, once (the dialog stays open over the toast): it reads the content API as the service.
    await expect(admin.getByTestId('service-token')).toContainText('Copy the token now')
    const token = await admin.getByTestId('service-token-value').inputValue()
    expect(token).toMatch(/^shd_/)
    expect((await admin.request.get('/api/v1/content/site', { headers: { authorization: `Bearer ${token}` } })).status()).toBe(200)
    await admin.getByTestId('service-token-done').click()
    await expect(admin.getByTestId('service-token')).toHaveCount(0)
    await expect(row).toContainText('Approved by Services Admin on')

    // On the host: handed over when approved, stopped until started.
    const onHost = admin.getByTestId(`service-host-${name}`)
    await expect(onHost).toContainText('Stopped')
    await expect(onHost).toContainText('in its own container')
    await admin.getByTestId(`service-start-${name}`).click()
    await expect(toasts(admin).getByText(`${name} is starting: the host gets and scans its image first.`, { exact: true })).toBeVisible()
    await expect(onHost).toContainText('Running')
    await admin.getByTestId(`service-stop-${name}`).click()
    await expect(toasts(admin).getByText(`${name} was stopped.`, { exact: true })).toBeVisible()
    await expect(onHost).toContainText('Stopped')
    await expect(admin.getByTestId(`service-start-${name}`)).toBeVisible()

    // Revoke: asked first, then the token is refused.
    await admin.getByTestId(`service-revoke-${name}`).click()
    await admin.getByRole('dialog').getByRole('button', { name: 'Revoke' }).click()
    await expect(toasts(admin).getByText(`${name} was revoked, and its token with it.`, { exact: true })).toBeVisible()
    await expect(row).toContainText('Revoked')
    // Off the host too.
    await expect(onHost).toHaveCount(0)
    expect((await admin.request.get('/api/v1/content/site', { headers: { authorization: `Bearer ${token}` } })).status()).toBe(401)
  } finally {
    await context.close()
  }
})
