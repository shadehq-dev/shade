import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, test } from '../test.ts'
import { createTeamMember, signIn, toasts } from '../helpers.ts'

/*
 * The approval flow (decision 0011 point 6; module platform design §2.3): the test instance has approvals switched on
 * (SHADE_PACKAGE_APPROVAL, e2e/server.ts). An admin uploads a server package no trusted key signed, made here from a
 * fixture with its signature taken off (no fixture is re-signed), reviews its checks, signs in again with the password
 * and a passkey (Chromium's virtual authenticator), types its name and approves it; then revokes the approval.
 */

/** Contexts made with `browser.newContext` inherit the project's admin session; these start signed out. */
const SIGNED_OUT = { cookies: [], origins: [] }

/**
 * A server package nobody signed: the signed fixture, renamed and without its signature, and without the list of what
 * it bundles, so the review says that is unknown. Format 3 transport: `{ manifest, files }`.
 */
function unsignedPackage(): Record<string, unknown> {
  const transport = JSON.parse(readFileSync('fixtures/dev-probe-0.0.2.shade-module.json', 'utf8')) as { manifest: Record<string, unknown>, files: Record<string, string> }
  const { signature: _signature, bundled: _bundled, ...manifest } = transport.manifest
  return { manifest: { ...manifest, name: 'approve-probe', description: 'A package nobody signed' }, files: transport.files }
}

test('approves a server package nobody signed after signing in again with a passkey, and revokes it (decision 0011)', async ({ page, browser }) => {
  // A whole approval, from a new account's passkey to the revocation: longer than 30 seconds on a CI runner.
  test.slow()
  // A fresh admin, signed in in a browser of their own with a passkey authenticator.
  const email = `approver-${randomUUID().slice(0, 8)}@shade.test`
  const password = `pw-${randomUUID()}`
  await createTeamMember(page.request, { email, name: 'Approval Admin', role: 'admin', password })
  const context = await browser.newContext({ locale: 'en-GB', storageState: SIGNED_OUT })
  const admin = await context.newPage()
  const cdp = await context.newCDPSession(admin)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true }
  })
  try {
    await signIn(admin, email, password)

    // The trust card says approvals are on.
    await admin.goto('/modules')
    const trust = admin.getByTestId('instance-trust')
    await trust.getByRole('button', { name: 'Technical details' }).click()
    await expect(trust.getByTestId('instance-trust-approvals')).toContainText('On')

    // Upload: it waits for approval, nothing runs.
    const file = unsignedPackage()
    const panel = admin.getByTestId('plugin-approvals')
    await panel.getByTestId('plugin-approvals-file').setInputFiles({ name: 'approve-probe.shade-module.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) })
    await expect(toasts(admin).getByText('approve-probe 0.0.2 is waiting for approval.', { exact: true })).toBeVisible()
    // SHA-256 of the package's canonical JSON: what an approval is for.
    const [waiting] = await (await admin.request.get('/api/packages/approvals')).json() as { name: string, hash: string }[]
    expect(waiting).toMatchObject({ name: 'approve-probe', hash: expect.stringMatching(/^[0-9a-f]{64}$/) })
    const hash = waiting!.hash
    const pending = panel.getByTestId('plugin-approval-pending-approve-probe')
    await expect(pending).toContainText('Uploaded by Approval Admin')
    await expect(pending).toContainText(hash)

    // Without two-factor or a passkey, the screen says to set one up before it asks anything.
    await panel.getByTestId('plugin-approval-review-approve-probe').click()
    const dialog = admin.getByRole('dialog')
    await expect(dialog.getByTestId('plugin-approval-needs-second-factor')).toContainText('Set up two-factor or a passkey on your account page before you approve a module.')
    await expect(dialog.getByTestId('plugin-approval-password')).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Cancel' }).click()

    // A passkey on the account page.
    await admin.goto('/profile')
    await admin.getByPlaceholder('Name, for example "Work laptop"').fill('Approval key')
    await admin.getByLabel('Password for the new passkey').fill(password)
    await admin.getByRole('button', { name: 'Add passkey' }).click()
    await expect(admin.getByText('Approval key')).toBeVisible()

    // Review: the warning, the checks, each finding ticked, the consent; then the password, the passkey and the name.
    await admin.goto('/modules')
    await admin.getByTestId('plugin-approval-review-approve-probe').click()
    // The one install screen (batch B4b): the approval's checks and signing in again around the same consent.
    const review = admin.getByTestId('plugin-install')
    await expect(review).toContainText('It runs inside SHADE and can read and change everything')
    await expect(review.getByTestId('plugin-install-signature')).toContainText('Approved by you on this screen, for exactly this file')
    await expect(review.getByTestId('plugin-approval-vulnerable')).toContainText('Unknown: the package doesn’t list what it bundles.')
    const findings = review.getByTestId('plugin-approval-findings')
    await expect(findings).toContainText('Whether it bundles known-vulnerable packages is unknown')
    await expect(review.getByTestId('plugin-install-capabilities')).toContainText('GET /hello (public)')
    const confirm = admin.getByTestId('plugin-install-confirm')
    await review.getByTestId('plugin-approval-password').fill(password)
    await review.getByTestId('plugin-install-name').fill('approve-probe')
    await expect(confirm).toBeDisabled()
    for (const box of await findings.getByRole('checkbox').all()) await box.check()
    await expect(confirm).toBeEnabled()
    await confirm.click()
    await expect(toasts(admin).getByText('approve-probe is approved. It runs after a restart.', { exact: true })).toBeVisible()

    // Approved: no longer waiting; listed with who approved it and its hash; installed, waiting for a restart.
    await expect(panel.getByTestId('plugin-approval-pending-approve-probe')).toHaveCount(0)
    const approved = panel.getByTestId('plugin-approval-approved-approve-probe')
    await expect(approved).toContainText('approve-probe 0.0.2, approved by Approval Admin on')
    await expect(approved).toContainText(hash)
    await expect(admin.getByTestId('plugin-package-approve-probe').getByTestId('plugin-package-approval')).toContainText('Approved by Approval Admin on')
    // The trust card's technical details (closed again since the account page) list it with its hash.
    await trust.getByRole('button', { name: 'Technical details' }).click()
    await expect(trust.getByTestId('instance-trust-hashes')).toContainText('approve-probe 0.0.2, approved by Approval Admin on')
    await expect(trust.getByTestId('instance-trust-hashes')).toContainText(hash)

    // Revoke: asked first, then switched off and left out at the next start.
    await approved.getByTestId('plugin-approval-revoke-approve-probe').click()
    await admin.getByRole('dialog').getByRole('button', { name: 'Revoke' }).click()
    await expect(toasts(admin).getByText('The approval of approve-probe was revoked and the module switched off.', { exact: true })).toBeVisible()
    await expect(panel.getByTestId('plugin-approval-approved-approve-probe')).toHaveCount(0)
    await expect(admin.getByTestId('plugin-package-approve-probe')).toContainText('Approval revoked')
  } finally {
    // Leave the instance as it was for the other tests on this server: no package waiting for a restart.
    await page.request.delete('/api/packages/server/approve-probe')
    await page.request.post('/api/packages/approvals/approve-probe/discard')
    await context.close()
  }
})
