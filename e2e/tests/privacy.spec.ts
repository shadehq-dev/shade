import { createDb } from '@shadestack/core/db'
import { expect, test } from '../test.ts'
import { testDatabaseUrl } from '../../scripts/test-database.mjs'
import { e2eDatabaseName } from '../servers.ts'

/** Runs SQL on this worker's database: an email to the person, as the email log keeps them. */
async function onDatabase<T>(run: (sql: ReturnType<typeof createDb>['$client']) => Promise<T>): Promise<T> {
  const url = new URL(process.env.E2E_DATABASE_URL ?? testDatabaseUrl())
  url.pathname = `/${e2eDatabaseName(url.pathname.slice(1), test.info().parallelIndex)}`
  const db = createDb(url.toString(), { max: 1 })
  try {
    return await run(db.$client)
  } finally {
    await db.$client.end()
  }
}

test('an admin looks up, downloads and deletes the personal data of one person', async ({ page }) => {
  // An email sent to the person, as the email log keeps it.
  const email = `privacy-${Date.now()}@example.test`
  await onDatabase(sql => sql`insert into email_log ("to", subject, source, status) values (${sql.json([email])}, 'Hallo', 'test', 'sent')`)

  await page.goto('/privacy')
  await page.getByRole('textbox', { name: 'Email address' }).fill(email.toUpperCase())
  await page.getByRole('button', { name: 'Look up' }).click()
  await expect(page.getByText('Emails sent to them: 1')).toBeVisible()

  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download (JSON)' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe(`personal-data-${email}.json`)

  await page.getByRole('button', { name: 'Delete everything that may go' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('Deleted 1 record', { exact: true }).first()).toBeVisible()
  await expect(page.getByText(`Nothing is kept about ${email}.`)).toBeVisible()
})

/*
 * Consent receipts (decision 0018 point 6): a visitor's choice where a category needs proof is kept, with the banner
 * configuration it answered; an admin finds it by the reference the banner showed, deletes it, and reads the log.
 */
test('an admin finds and deletes a visitor\'s consent receipts by their reference, and reads the banner\'s versions', async ({ page }) => {
  expect((await page.request.put('/api/plugins/catalog/test-consent/enabled', { data: { enabled: true } })).ok()).toBe(true)
  try {
    const { raw } = await (await page.request.post('/api/tokens', { data: { name: `Consent ${Date.now()}`, kind: 'read' } })).json() as { raw: string }
    const site = await (await page.request.get('/api/v1/content/site', { headers: { authorization: `Bearer ${raw}` } })).json() as {
      consent: { key: string, version: string, needsProof: boolean }[]
      consentConfiguration: string | null
    }
    const category = site.consent.find(entry => entry.key === 'test-consent.embed')
    expect(category).toMatchObject({ needsProof: true })
    expect(site.consentConfiguration).toEqual(expect.any(String))

    const receiptId = crypto.randomUUID()
    const choices = site.consent.map(entry => ({ key: entry.key, version: entry.version, granted: entry.key === 'test-consent.embed' }))
    const send = (granted: boolean) => page.request.post('/api/v1/user/account/consent-receipt', {
      data: { receiptId, configuration: site.consentConfiguration, choices: choices.map(choice => choice.key === 'test-consent.embed' ? { ...choice, granted } : choice) },
      headers: { 'x-forwarded-for': '203.0.113.73' }
    })
    expect((await send(true)).status()).toBe(204)
    expect((await send(false)).status()).toBe(204)
    // What the configuration does not ask is refused.
    expect((await page.request.post('/api/v1/user/account/consent-receipt', {
      data: { receiptId, configuration: site.consentConfiguration, choices: [{ key: 'other.thing', version: '0123456789abcdef', granted: true }] },
      headers: { 'x-forwarded-for': '203.0.113.73' }
    })).status()).toBe(422)

    await page.goto('/privacy')
    await expect(page.getByRole('heading', { name: 'Consent banner versions' })).toBeVisible()
    await expect(page.getByText(/^Live since /).first()).toBeVisible()
    await page.getByRole('textbox', { name: 'Reference of the choice' }).fill(receiptId)
    await page.getByRole('button', { name: 'Find receipts' }).click()
    await expect(page.getByText('test-consent.embed: allowed')).toBeVisible()
    await expect(page.getByText('test-consent.embed: refused')).toBeVisible()
    await page.getByRole('button', { name: 'Delete these receipts' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
    await expect(page.getByText('Deleted 2 receipts', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('No receipts with this reference.')).toBeVisible()
  } finally {
    expect((await page.request.put('/api/plugins/catalog/test-consent/enabled', { data: { enabled: false } })).ok()).toBe(true)
  }
})
