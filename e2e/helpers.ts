import { expect, type APIRequestContext } from '@playwright/test'

/** What the contact form needs before it can be on: email, and somewhere to send messages. */
export async function setUpContactForm(request: APIRequestContext) {
  expect((await request.put('/api/email/settings', {
    data: { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'site@voorbeeld.test', smtp: { host: 'smtp.mail.invalid', port: 587, secure: false, username: '' } }
  })).ok()).toBe(true)
  expect((await request.put('/api/plugin-catalog/contact-form/settings', { data: { values: { recipients: 'info@voorbeeld.test' } } })).ok()).toBe(true)
}
