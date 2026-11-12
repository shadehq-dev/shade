import { expect, type APIRequestContext, type Page } from '@playwright/test'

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
