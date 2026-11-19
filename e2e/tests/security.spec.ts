import { createHmac, randomUUID } from 'node:crypto'
import { expect, test, type Browser, type Page } from '../test.ts'
import { createTeamMember, signIn } from '../helpers.ts'
import { expectAccessible } from '../a11y.ts'

/** RFC 6238 code (SHA-1, 6 digits, 30 s) for a base32 secret, like an authenticator app. */
function totp(secret: string, at = Date.now()): string {
  let bits = ''
  for (const char of secret.replace(/=+$/, '').toUpperCase()) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(char).toString(2).padStart(5, '0')
  const key = Buffer.from(bits.match(/.{8}/g)!.map(byte => Number.parseInt(byte, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)))
  const hmac = createHmac('sha1', key).update(counter).digest()
  const offset = hmac[hmac.length - 1]! & 0xf
  return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

/** Contexts made with `browser.newContext` inherit the project's admin session; these start signed out. */
const SIGNED_OUT = { cookies: [], origins: [] }

/** A fresh editor, created through the API as the signed-in admin, and a clean browser to sign in as them. */
async function newEditor(page: Page, browser: Browser) {
  const email = `editor-${randomUUID().slice(0, 8)}@shade.test`
  const password = `pw-${randomUUID()}`
  await createTeamMember(page.request, { email, name: 'Security Editor', role: 'editor', password })
  const context = await browser.newContext({ locale: 'en-GB', storageState: SIGNED_OUT })
  return { email, password, context, page: await context.newPage() }
}

test('two-factor: set up with a QR code, then asked for at sign-in', async ({ page, browser }) => {
  const editor = await newEditor(page, browser)
  await signIn(editor.page, editor.email, editor.password)

  await editor.page.goto('/profile')
  await editor.page.getByRole('button', { name: 'Turn on' }).click()
  await editor.page.getByLabel('Your password').fill(editor.password)
  await editor.page.getByRole('button', { name: 'Confirm', exact: true }).click()
  await expect(editor.page.getByLabel('QR code for your authenticator app')).toBeVisible()
  // Setting two-factor up meets WCAG 2.1 AA (decision 0016 point 10), the QR code showing.
  await expectAccessible(editor.page)
  const secret = (await editor.page.locator('code').first().textContent())!.trim()
  await editor.page.getByLabel('Code from the app').fill(totp(secret))
  await editor.page.getByRole('button', { name: 'Turn on' }).click()
  await expect(editor.page.getByText('On: signing in asks for a code from your app.')).toBeVisible()

  // A new browser: the password is not enough any more.
  const fresh = await browser.newContext({ locale: 'en-GB', storageState: SIGNED_OUT })
  const second = await fresh.newPage()
  await signIn(second, editor.email, editor.password, { stays: true })
  await expect(second.getByLabel('Code', { exact: true })).toBeVisible()
  // Asking for the code, and saying it was wrong, meet WCAG 2.1 AA too.
  await expectAccessible(second)
  await second.getByLabel('Code', { exact: true }).fill('000000')
  await second.getByRole('button', { name: 'Verify' }).click()
  await expect(second.getByText('Invalid code')).toBeVisible()
  await expectAccessible(second)
  await second.getByLabel('Code', { exact: true }).fill(totp(secret, Date.now() + 30_000))
  await second.getByRole('button', { name: 'Verify' }).click()
  await expect(second).not.toHaveURL(/\/login/)
  await fresh.close()

  // Lost the phone: an admin resets their two-factor on the Team screen, and the password is enough again.
  await page.goto('/team?role=editor')
  await page.getByRole('textbox', { name: /Search/ }).fill(editor.email)
  const row = page.getByRole('row').filter({ hasText: editor.email })
  await row.getByRole('button', { name: 'Actions' }).click()
  await page.getByRole('menuitem', { name: 'Reset two-factor' }).click()
  // A confirming dialog, open over the Team screen, meets WCAG 2.1 AA.
  await expect(page.getByRole('dialog')).toBeVisible()
  await expectAccessible(page)
  await page.getByRole('dialog').getByRole('button', { name: 'Reset two-factor' }).click()
  await expect(page.getByText(/two-factor/i).first()).toBeVisible()
  const third = await (await browser.newContext({ locale: 'en-GB', storageState: SIGNED_OUT })).newPage()
  await signIn(third, editor.email, editor.password)
  await expect(third.getByLabel('Code', { exact: true })).toHaveCount(0)
  await third.context().close()
  await editor.context.close()
})

test('passkeys: add one on the account page, then sign in with it', async ({ page, browser }) => {
  const editor = await newEditor(page, browser)
  // Chromium's virtual authenticator plays Touch ID / Windows Hello.
  const cdp = await editor.context.newCDPSession(editor.page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true }
  })

  await signIn(editor.page, editor.email, editor.password)
  await editor.page.goto('/profile')
  await editor.page.getByPlaceholder('Name, for example "Work laptop"').fill('Test key')
  // The password first: a session alone does not add a passkey (review F2).
  const passwordField = editor.page.getByLabel('Password for the new passkey')
  await passwordField.fill('not the password')
  await editor.page.getByRole('button', { name: 'Add passkey' }).click()
  await expect(editor.page.getByText('Password is incorrect')).toBeVisible()
  const refused = await editor.page.request.get('/api/auth/passkey/generate-register-options')
  expect(refused.status()).toBe(403)
  await passwordField.fill(editor.password)
  await editor.page.getByRole('button', { name: 'Add passkey' }).click()
  await expect(editor.page.getByText('Test key')).toBeVisible()

  // Sign out and back in with the passkey, no password.
  await editor.page.request.post('/api/auth/logout')
  await editor.page.goto('/login')
  await editor.page.getByRole('button', { name: 'Sign in with a passkey' }).click()
  await expect(editor.page).not.toHaveURL(/\/login/)
  await editor.context.close()
})

test('refuses a sign-in sent from another site', async ({ request }) => {
  const response = await request.post('/api/auth/login', { headers: { origin: 'https://evil.example' }, data: { email: 'admin@shade.test', password: 'whatever' } })
  expect(response.status()).toBe(403)
  expect(await response.json()).toMatchObject({ error: { code: 'FORBIDDEN' } })
})

test('the admin screens run under a Content-Security-Policy without breaking it', async ({ page }) => {
  // Chromium logs every blocked script, style, image or frame as "Refused to …".
  const refused: string[] = []
  page.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) refused.push(`${page.url()}: ${message.text()}`)
  })
  const response = await page.goto('/')
  const policy = response?.headers()['content-security-policy'] ?? ''
  expect(policy).toContain('script-src \'self\' \'sha256-')
  expect(policy).not.toMatch(/script-src[^;]*unsafe-inline/)
  expect(policy).toContain('frame-ancestors \'none\'')
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  // Icons come from the admin itself, not from the Iconify API.
  const icons = await page.request.get('/_nuxt_icon/lucide.json?icons=house')
  expect(await icons.json()).toMatchObject({ prefix: 'lucide', icons: { house: {} } })

  const created = await page.request.post('/api/collections/entry-probe-pages', { data: { data: { title: 'CSP check', slug: `csp-${Date.now()}` } } })
  const { id } = await created.json() as { id: string }
  for (const path of [`/collections/entry-probe-pages/${id}`, '/media', '/settings', '/team', '/tokens', '/profile', '/plugins']) {
    await page.goto(path)
    await page.waitForLoadState('networkidle')
  }
  await page.goto('/login')
  await page.waitForLoadState('networkidle')
  expect(refused).toEqual([])
})
