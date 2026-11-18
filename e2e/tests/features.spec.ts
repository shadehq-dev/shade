import { createDb } from '@shadestack/core/db'
import { expect, test } from '../test.ts'
import { expectAccessible } from '../a11y.ts'
import { testDatabaseUrl } from '../../scripts/test-database.mjs'
import { e2eDatabaseName } from '../servers.ts'

/** Runs SQL on this worker's database: the worker's health round would pause a feature, which a test cannot wait for. */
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

/*
 * The switch per optional feature (decision 0004 point 20.5): an admin switches Webhooks off on the Settings screen, after a
 * question about what stops. Its sidebar entry and screen go, and its routes answer 404; the data stays, and switching it
 * on again brings everything back.
 */
test('switches webhooks off and on from the Settings screen: the screen goes, /api/webhooks answers 404, the data stays', async ({ page }) => {
  const stamp = Date.now()
  const url = `https://switch-${stamp}.invalid/in`
  const created = await page.request.post('/api/webhooks', { data: { url, events: ['event-probe.lead.received'], description: `Switch ${stamp}` } })
  expect(created.ok()).toBe(true)
  const { endpoint } = await created.json() as { endpoint: { id: string } }

  try {
    // Its entry is in the settings area's menu.
    const entry = page.getByTestId('settings-nav').getByRole('link', { name: 'Webhooks' })
    await page.goto('/settings')
    await expect(entry).toBeVisible()
    await page.goto('/settings#features')
    const card = page.getByTestId('feature-switches')
    await expect(card.getByRole('switch')).toHaveCount(7)
    await expectAccessible(page)
    const webhooks = card.getByRole('switch', { name: 'Webhooks' })
    await expect(webhooks).toBeChecked()

    // Asked first: what stops, and that the data stays. Cancelling changes nothing.
    await webhooks.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Switch off Webhooks?')
    await expect(dialog).toContainText('Nothing is deleted')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(webhooks).toBeChecked()
    expect((await page.request.get('/api/webhooks')).status()).toBe(200)

    await webhooks.click()
    await page.getByRole('dialog').getByRole('button', { name: 'Switch off' }).click()
    await expect(page.getByText('Webhooks is off').first()).toBeVisible()
    await expect(webhooks).not.toBeChecked()
    await page.goto('/settings')
    await expect(page.getByTestId('settings-nav')).toBeVisible()
    await expect(entry).toHaveCount(0)
    expect((await page.request.get('/api/webhooks')).status()).toBe(404)
    await page.goto('/webhooks')
    await expect(page.getByText('This part of SHADE is switched off.')).toBeVisible()

    // On again: the screen, the routes and the address are back.
    await page.goto('/settings#features')
    await page.getByTestId('feature-switches').getByRole('switch', { name: 'Webhooks' }).click()
    await expect(page.getByText('Webhooks is on').first()).toBeVisible()
    await page.goto('/settings')
    await expect(entry).toBeVisible()
    expect((await page.request.get('/api/webhooks')).status()).toBe(200)
    await page.goto('/webhooks')
    await expect(page.getByText(`Switch ${stamp}`).first()).toBeVisible()
  } finally {
    await page.request.put('/api/settings/features/webhooks', { data: { enabled: true } })
    await page.request.delete(`/api/webhooks/${endpoint.id}`)
  }
})

test('refuses to switch off a feature SHADE needs, and keeps the audit of a switch', async ({ page }) => {
  const refused = await page.request.put('/api/settings/features/audit', { data: { enabled: false } })
  expect(refused.status()).toBe(422)
  expect((await page.request.put('/api/settings/features/nothing', { data: { enabled: false } })).status()).toBe(404)
  try {
    expect((await page.request.put('/api/settings/features/realtime', { data: { enabled: false } })).ok()).toBe(true)
    const audit = await (await page.request.get('/api/audit?action=features.disable')).json() as { items: { action: string, targetId: string }[] }
    expect(audit.items.some(entry => entry.action === 'features.disable' && entry.targetId === 'realtime')).toBe(true)
  } finally {
    await page.request.put('/api/settings/features/realtime', { data: { enabled: true } })
  }
})

/*
 * A feature SHADE paused after repeated failures (decision 0004 point 20.6): the Settings card says so with the reason and a
 * Resume button that asks first; the Plugins page lists it beside the plugins' health; resuming brings it back, audited.
 * The pause is set in the database, as the worker's health round would (that round, and what it counts, is tested on the
 * service).
 */
test('shows a paused feature with its reason and Resume on the Settings card, and resuming brings it back', async ({ page }) => {
  await onDatabase(sql => sql.unsafe(
    `insert into feature_switches (name, enabled, paused_at, paused_reason) values ('payments', true, now(), $1::jsonb)
     on conflict (name) do update set enabled = true, paused_at = now(), paused_reason = $1::jsonb`,
    [JSON.stringify([{ kind: 'errors', count: 12 }])]
  ))
  try {
    const health = await (await page.request.get('/api/features/health')).json() as { feature: string, state: string, healthy: boolean }[]
    expect(health.find(row => row.feature === 'payments')).toMatchObject({ state: 'paused', healthy: false })
    expect(health.find(row => row.feature === 'webhooks')).toMatchObject({ state: 'on', healthy: true })

    await page.goto('/plugins')
    await expect(page.getByTestId('feature-health-payments')).toContainText('Payments')
    await expect(page.getByTestId('feature-health-payments')).toContainText('paused after repeated failures')

    await page.goto('/settings#features')
    const alert = page.getByTestId('feature-paused-payments')
    await expect(alert).toContainText('Payments is paused')
    await expect(alert).toContainText('12 errors in its tasks and jobs')
    await expect(page.getByTestId('feature-paused-webhooks')).toHaveCount(0)
    await expectAccessible(page)

    // Asked first; cancelling changes nothing.
    await page.getByTestId('feature-resume-payments').click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Resume Payments?')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(alert).toBeVisible()

    await page.getByTestId('feature-resume-payments').click()
    await page.getByRole('dialog').getByRole('button', { name: 'Resume' }).click()
    await expect(page.getByText('Payments is resumed').first()).toBeVisible()
    await expect(alert).toHaveCount(0)
    await expect(page.getByTestId('feature-switches').getByRole('switch', { name: 'Payments' })).toBeChecked()

    const resumed = await (await page.request.get('/api/features/health')).json() as { feature: string, state: string }[]
    expect(resumed.find(row => row.feature === 'payments')?.state).toBe('on')
    const audit = await (await page.request.get('/api/audit?action=features.resume')).json() as { items: { action: string, targetId: string }[] }
    expect(audit.items.some(entry => entry.action === 'features.resume' && entry.targetId === 'payments')).toBe(true)
    // Resuming what is not paused changes nothing.
    expect((await page.request.post('/api/settings/features/payments/resume')).ok()).toBe(true)
    expect((await page.request.post('/api/settings/features/audit/resume')).status()).toBe(422)
  } finally {
    await onDatabase(sql => sql.unsafe('update feature_switches set paused_at = null, paused_reason = null where name = \'payments\''))
  }
})
