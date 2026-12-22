import { createHash } from 'node:crypto'
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import { createDb } from '@shadestack/core/db'
import { testDatabaseUrl } from '../scripts/test-database.mjs'
import { e2eDatabaseName } from './servers.ts'

/** Runs SQL on this worker's database: what a test cannot wait for or reach through the API (a delivery that gave up, an email link's effect). */
export async function onDatabase<T>(run: (sql: ReturnType<typeof createDb>['$client']) => Promise<T>): Promise<T> {
  const url = new URL(process.env.E2E_DATABASE_URL ?? testDatabaseUrl())
  url.pathname = `/${e2eDatabaseName(url.pathname.slice(1), test.info().parallelIndex)}`
  const db = createDb(url.toString(), { max: 1 })
  try {
    return await run(db.$client)
  } finally {
    await db.$client.end()
  }
}

/** Email, set up to a host that does not exist: what modules and password links need before they work. */
export async function setUpEmail(request: APIRequestContext) {
  expect((await request.put('/api/email/settings', {
    data: { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'site@voorbeeld.test', smtp: { host: 'smtp.mail.invalid', port: 587, secure: false, username: '' } }
  })).ok()).toBe(true)
}

/** Email back to not set up (no server), for specs that set it up only to get past the first check. */
export async function tearDownEmail(request: APIRequestContext) {
  expect((await request.put('/api/email/settings', {
    data: { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'site@voorbeeld.test', smtp: { host: '', port: 587, secure: false, username: '' } }
  })).ok()).toBe(true)
}

/**
 * The toasts on screen. A toast's screen-reader copy (Reka's aria-live span, outside this region) holds its title as
 * its own text node, which `getByText` matches even with `exact`, a few frames after the toast shows.
 */
export function toasts(page: Page) {
  return page.getByRole('region', { name: /^Notifications/ })
}

/**
 * English as a hidden language next to Dutch, if the site has no English yet: what specs that show per-language
 * fields need, whichever spec ran before them on their worker's server (servers.ts).
 */
export async function withHiddenEnglish(request: APIRequestContext) {
  const languages = await (await request.get('/api/languages')).json() as { default: string, others: { code: string, visible: boolean }[] }
  if (languages.others.some(other => other.code === 'en')) return
  const others = [...languages.others, { code: 'en', visible: false }]
  expect((await request.patch('/api/settings', { data: { languages: { default: languages.default, others } } })).ok()).toBe(true)
}

/** What `POST /api/team` takes; without a password the member is invited by email instead. */
export interface TeamMemberInput {
  email: string
  name: string
  role: 'admin' | 'editor' | 'ai'
  password?: string
  customRole?: string
}

/** A team member made over the API as whoever `request` is signed in as (an admin): their id. */
export async function createTeamMember(request: APIRequestContext, member: TeamMemberInput) {
  const response = await request.post('/api/team', { data: member })
  expect(response.ok(), await response.text()).toBe(true)
  return await response.json() as { id: string }
}

/**
 * The sign-in rate limit counts per address (`apps/api/src/http/limits.ts`, `teamSignIn`): ten sign-in steps an
 * address may make in a quarter hour, and a refused step (429) leaves the page on /login. Every worker signs in from
 * the machine's own address, so the suite would exhaust it at once; each test therefore signs in from an address of
 * its own, in the IPv6 documentation range (2001:db8::/32, RFC 3849, never routed), derived from the test's id,
 * repeat, retry and worker, so no two executions share one and the suite's sign-ins never add up on a single
 * address. One address per execution, not per worker: a worker runs many specs and their sign-ins once shared its
 * address, which CI's two-worker dash shards exhausted (runs 50988131199 and 50986484189 refused the security
 * specs' sign-ins with 429). Every endpoint that carries the per-address budget is covered, not only the password
 * sign-in: the code check, the passkey ceremony, the password links and the identity providers are limited the same
 * way (`apps/api/src/http/controllers/auth.ts`, `signInLimit` and `PASSKEY_SIGN_IN_LIMITS`). A context that names an
 * address of its own (`extraHTTPHeaders`, as roles.spec and slots.spec do) keeps it. Only the browser tests'
 * requests change, never the limit.
 */
async function fromTestAddress(page: Page) {
  const info = test.info()
  const digest = createHash('sha256').update([info.testId, info.repeatEachIndex, info.retry, info.parallelIndex].join(':')).digest()
  const group = (offset: number) => digest.readUInt16BE(offset).toString(16)
  // The limit counts an IPv6 address by its /64 (`apps/api/src/http/client-ip.ts`), so the first four groups carry
  // the distinction between executions.
  const address = `2001:db8:${group(0)}:${group(2)}::${group(4)}`
  await page.route(/\/api\/auth\/(login|two-factor|owner-setup|forgot-password|reset-password|confirm-email|oidc\/|callback\/|passkey\/generate-authenticate-options|passkey\/verify-authentication)/, async (route) => {
    const headers = route.request().headers()
    await route.fallback({ headers: headers['x-forwarded-for'] ? headers : { ...headers, 'x-forwarded-for': address } })
  })
}

/**
 * Signs in on the login screen and waits until it is left. `stays` is for a sign-in that is not over at the screen
 * (a second factor to give, a refusal to read): the form is only sent. `at` is the admin's address, for a page whose
 * base URL is another (a site's tests).
 */
export async function signIn(page: Page, email: string, password: string, options: { stays?: boolean, at?: string } = {}) {
  await fromTestAddress(page)
  await page.goto(`${options.at ?? ''}/login`)
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  if (!options.stays) await expect(page).not.toHaveURL(/\/login/)
}

/**
 * Opens a section's view in the sidebar (Content, Customers) and returns it, unless a screen inside it already opened
 * it. `root` is the page, or the phone's menu.
 */
export async function openSection(root: Page | Locator, name: string) {
  const view = root.getByRole('navigation', { name, exact: true })
  if (!await view.isVisible()) await root.getByTestId('work-nav').getByRole('button', { name, exact: true }).click()
  await expect(view).toBeVisible()
  return view
}
