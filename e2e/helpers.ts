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

/** Email, set up to a host that does not exist: what plugins and password links need before they work. */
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
 * The sign-in rate limit counts per address (`apps/api/src/http/limits.ts`), and every worker signs in from the same
 * one: under parallel workers the limit is reached and a sign-in stays on /login. So the sign-in request leaves from
 * an address of the worker's own (TEST-NET-2, by its parallel index), as roles.spec and slots.spec give theirs; a
 * context that names an address of its own keeps it. Only the browser tests' requests change, never the limit.
 */
async function fromWorkerAddress(page: Page) {
  const address = `198.51.100.${10 + test.info().parallelIndex}`
  await page.route('**/api/auth/login', async (route) => {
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
  await fromWorkerAddress(page)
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
