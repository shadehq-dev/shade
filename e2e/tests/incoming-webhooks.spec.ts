import { createHmac } from 'node:crypto'
import { expect, test } from '../test.ts'

/*
 * Incoming webhooks (decision 0002 point 9.9, batch C1), end to end on the browser tests' instance: an admin enters
 * the signing secrets of core's fixture module webhook-probe on its settings page (kept sealed, never shown again);
 * a provider's server then sends it a Stripe event and a Standard Webhooks delivery. Each is taken once, however
 * often it is delivered; a forged one is refused and shows in the audit log. The schemes, the replay window and the
 * rotation are tested in `apps/api/test/http/controllers/modules.webhooks.test.ts`.
 */

const STRIPE = `whsec_e2e_${Date.now()}`
const STANDARD = `whsec_${Buffer.from(`e2e standard secret ${Date.now()}`).toString('base64')}`

function stripeHeaders(body: string): Record<string, string> {
  const t = Math.floor(Date.now() / 1000)
  return { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${createHmac('sha256', STRIPE).update(`${t}.${body}`).digest('hex')}` }
}

function standardHeaders(id: string, body: string): Record<string, string> {
  const t = Math.floor(Date.now() / 1000)
  const signature = createHmac('sha256', Buffer.from(STANDARD.slice('whsec_'.length), 'base64')).update(`${id}.${t}.${body}`).digest('base64')
  return { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': String(t), 'webhook-signature': `v1,${signature}` }
}

test('takes a plugin\'s signed webhooks once each with the secrets an admin entered, and audits a forged one', async ({ page }) => {
  // Installed switched off (e2e/server.ts), so no other screen has it.
  expect((await page.request.put('/api/packages/catalog/webhook-probe/enabled', { data: { enabled: true } })).ok()).toBe(true)
  await page.goto('/plugin-settings/webhook-probe')
  const form = page.getByTestId('plugin-settings-form')
  await form.getByLabel('Stripe signing secret', { exact: true }).fill(STRIPE)
  await form.getByLabel('Standard Webhooks signing secret', { exact: true }).fill(STANDARD)
  await form.getByRole('button', { name: 'Save' }).click()
  // Sealed: the form never shows a secret again.
  await page.reload()
  await expect(page.getByTestId('plugin-settings-form').getByLabel('Stripe signing secret', { exact: true })).toHaveValue('')

  const base = '/api/v1/account/webhook-probe'
  const before = await (await page.request.get(`${base}/received`)).json() as { stripe: number, standard: number }
  const event = `{"id":"evt_e2e_${Date.now()}","type":"payment_intent.succeeded"}`
  const first = await page.request.post(`${base}/stripe`, { data: event, headers: stripeHeaders(event) })
  expect(first.status()).toBe(200)
  const again = await page.request.post(`${base}/stripe`, { data: event, headers: stripeHeaders(event) })
  expect(again.headers()['idempotent-replayed']).toBe('true')

  const delivery = `{"type":"booking.created","at":${Date.now()}}`
  const headers = standardHeaders(`msg_e2e_${Date.now()}`, delivery)
  expect((await page.request.post(`${base}/standard`, { data: delivery, headers })).status()).toBe(200)
  expect((await page.request.post(`${base}/standard`, { data: delivery, headers })).headers()['idempotent-replayed']).toBe('true')
  expect(await (await page.request.get(`${base}/received`)).json()).toEqual({ stripe: before.stripe + 1, standard: before.standard + 1 })

  // A forged call: refused without saying why, and the refusal is in the audit log.
  const forged = await page.request.post(`${base}/stripe`, { data: event, headers: { ...stripeHeaders(event), 'stripe-signature': 't=1,v1=00' } })
  expect(forged.status()).toBe(401)
  await page.goto('/audit')
  await page.getByRole('textbox', { name: 'Search the summaries' }).fill('webhook-probe:POST /stripe')
  await expect(page.getByRole('row').filter({ hasText: 'Refused a webhook call to webhook-probe:POST /stripe' }).first()).toBeVisible()
  expect((await page.request.put('/api/packages/catalog/webhook-probe/enabled', { data: { enabled: false } })).ok()).toBe(true)
})
