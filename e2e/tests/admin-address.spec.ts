import { startAddressServer } from '../address-server.ts'
import { E2E_ADDRESS_SERVER, e2eAdminAddress, e2eBaseUrl } from '../servers.ts'
import { expect, test } from '../test.ts'

/*
 * The admin on an address of its own (SHADE_ADMIN_URL, decision 0003 point 13; naming pull request 10): the server
 * after the workers' own (started here) answers the API at localhost and the admin at admin.localhost. Opening the admin at the API's
 * address leads to the admin's; signing in works there, and the session belongs to the admin's host only.
 */

const API = e2eBaseUrl(E2E_ADDRESS_SERVER)
const ADMIN = e2eAdminAddress()

// Signed out, on this server: the workers' sessions are for their own servers.
test.use({ baseURL: API, storageState: { cookies: [], origins: [] } })

// The server runs only while this spec does (address-server.ts).
let stopServer: (() => void) | undefined
test.beforeAll(async () => {
  test.setTimeout(200_000)
  stopServer = await startAddressServer()
})
test.afterAll(() => stopServer?.())

test('leads to the admin\'s own address, signs in there, and keeps the session on its host', async ({ page }) => {
  await page.goto(`${API}/login`)
  await expect(page).toHaveURL(`${ADMIN}/login`)
  await page.getByLabel('Email').fill(process.env.E2E_ADMIN_EMAIL!)
  await page.getByLabel('Password').fill(process.env.E2E_ADMIN_PASSWORD!)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).not.toHaveURL(/\/login/)
  expect(new URL(page.url()).origin).toBe(ADMIN)

  // The session cookie is the admin host's alone.
  const cookies = await page.context().cookies()
  expect(cookies.length).toBeGreaterThan(0)
  expect(new Set(cookies.map(cookie => cookie.domain))).toEqual(new Set(['admin.localhost']))
  // From the page: the browser resolves admin.localhost, Node's resolver does not.
  expect(await page.evaluate(async () => (await fetch('/api/auth/me')).status)).toBe(200)

  // A screen opened at the API's address still leads to the admin's, signed in.
  await page.goto(`${API}/team`)
  await expect(page).toHaveURL(`${ADMIN}/team`)
  await expect(page.getByRole('heading', { name: 'Team' }).first()).toBeVisible()

  // The API's own address keeps what it serves: the health check and security.txt.
  expect((await page.request.get(`${API}/health/live`)).status()).toBe(200)
  expect((await page.request.get(`${API}/.well-known/security.txt`)).status()).toBe(200)
})
