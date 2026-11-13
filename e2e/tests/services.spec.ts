import { randomUUID } from 'node:crypto'
import { expect, test } from '../test.ts'
import { toasts } from '../helpers.ts'

/*
 * The Services screen (decision 0002 point 14; shade-services plan step H2): an admin pastes a service's declaration, reviews
 * what it asks for, signs in again with the password and a passkey (Chromium's virtual authenticator), types its name
 * and approves it; on the host (a stand-in for shade-services, fake-host.ts) it is started, which hands the host a
 * token of the service's own that reads the content API (step H6: never shown, since this instance has a host), its log
 * and use are read, and it is stopped; revoking takes the token away and the service off the host.
 */

/** Contexts made with `browser.newContext` inherit the project's admin session; these start signed out. */
const SIGNED_OUT = { cookies: [], origins: [] }

test('approves a service after signing in again with a passkey, starts it with its token through the host, and revokes it (decision 0002 point 14)', async ({ page, browser }) => {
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
    await admin.getByLabel('Password for the new passkey').fill(password)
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
    // While it approves, the dialog stays: closed, the answer (a token without a host) would have nowhere to go.
    let answer!: () => void
    const held = new Promise<void>((resolve) => {
      answer = resolve
    })
    await admin.route('**/api/services/*/approve', async (route) => {
      await held
      await route.continue()
    }, { times: 1 })
    await confirm.click()
    await expect(confirm).toBeDisabled()
    await admin.keyboard.press('Escape')
    await expect(review).toBeVisible()
    await expect(admin.getByRole('dialog').getByRole('button', { name: 'Cancel' })).toBeDisabled()
    answer()

    // With a host there is no token to copy: the dialog closes, and the host gets one at every start.
    await expect(toasts(admin).getByText(`${name} is approved. Start it: the host gives it its token.`, { exact: true })).toBeVisible()
    await expect(admin.getByTestId('service-token')).toHaveCount(0)
    await expect(admin.getByTestId('service-approval')).toHaveCount(0)
    await expect(row).toContainText('Approved by Services Admin on')

    // On the host: handed over when approved, stopped until started.
    const onHost = admin.getByTestId(`service-host-${name}`)
    await expect(onHost).toContainText('Stopped')
    await expect(onHost).toContainText('in its own container')
    await admin.getByTestId(`service-start-${name}`).click()
    await expect(toasts(admin).getByText(`${name} is starting with a new token: the host gets and scans its image first.`, { exact: true })).toBeVisible()
    await expect(onHost).toContainText('Running')

    // Its log and use on the host: the token the start brought reads the content API as the service.
    await admin.getByTestId(`service-logs-${name}`).click()
    const logs = admin.getByTestId('service-logs')
    await expect(logs.getByTestId('service-log-lines')).toContainText(`host started ${name}`)
    await expect(logs.getByTestId('service-log-lines')).toContainText('SHADE\'s content API answered 200 to the service\'s token')
    await expect(logs.getByTestId('service-metrics')).toContainText('64 of 512 MB now')
    await admin.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click()
    await expect(logs).toHaveCount(0)
    await admin.getByTestId(`service-stop-${name}`).click()
    await expect(toasts(admin).getByText(`${name} was stopped.`, { exact: true })).toBeVisible()
    await expect(onHost).toContainText('Stopped')
    await expect(admin.getByTestId(`service-start-${name}`)).toBeVisible()

    // Revoke: asked first; its token goes with it (services.test.ts and host.test.ts check it is refused).
    await admin.getByTestId(`service-revoke-${name}`).click()
    await admin.getByRole('dialog').getByRole('button', { name: 'Revoke' }).click()
    await expect(toasts(admin).getByText(`${name} was revoked, and its token with it.`, { exact: true })).toBeVisible()
    await expect(row).toContainText('Revoked')
    // Off the host too.
    await expect(onHost).toHaveCount(0)
  } finally {
    await context.close()
  }
})
