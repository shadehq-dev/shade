import { expect, test } from '../test.ts'
import { onDatabase } from '../helpers.ts'
import { expectAccessible } from '../a11y.ts'

/*
 * The switch per switchable module (decision 0003 point 20.5): an admin switches Webhooks off on the Settings screen, after a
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
    await page.goto('/settings#modules')
    await expect(page.locator('#modules')).toBeAttached()
    const card = page.getByTestId('module-switches')
    // One switch per switchable module (switch: true in shade/exports/modules.ts): accounts, ai, business, cache,
    // channels, consent, country-nl, data, files, kv, notify, programs, realtime, search, webhooks.
    await expect(card.getByRole('switch')).toHaveCount(15)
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
    await expect(page.getByText('This module is switched off.')).toBeVisible()

    // On again: the screen, the routes and the address are back.
    await page.goto('/settings#modules')
    await page.getByTestId('module-switches').getByRole('switch', { name: 'Webhooks' }).click()
    await expect(page.getByText('Webhooks is on').first()).toBeVisible()
    await page.goto('/settings')
    await expect(entry).toBeVisible()
    expect((await page.request.get('/api/webhooks')).status()).toBe(200)
    await page.goto('/webhooks')
    await expect(page.getByText(`Switch ${stamp}`).first()).toBeVisible()
  } finally {
    await page.request.put('/api/settings/modules/webhooks', { data: { enabled: true } })
    await page.request.delete(`/api/webhooks/${endpoint.id}`)
  }
})

test('refuses to switch off a module SHADE needs, and keeps the audit of a switch', async ({ page }) => {
  const refused = await page.request.put('/api/settings/modules/audit', { data: { enabled: false } })
  expect(refused.status()).toBe(422)
  expect((await page.request.put('/api/settings/modules/nothing', { data: { enabled: false } })).status()).toBe(404)
  try {
    expect((await page.request.put('/api/settings/modules/realtime', { data: { enabled: false } })).ok()).toBe(true)
    const audit = await (await page.request.get('/api/audit?action=modules.disable')).json() as { items: { action: string, targetId: string }[] }
    expect(audit.items.some(entry => entry.action === 'modules.disable' && entry.targetId === 'realtime')).toBe(true)
  } finally {
    await page.request.put('/api/settings/modules/realtime', { data: { enabled: true } })
  }
})

/*
 * A module SHADE paused after repeated failures (decision 0003 point 20.6): the Settings card says so with the reason and a
 * Resume button that asks first; the Modules page lists it beside the modules' health; resuming brings it back, audited.
 * The pause is set in the database, as the kernel's fault boundary would (that round, and what it counts, is tested on the
 * service).
 */
test('shows a paused module with its reason and Resume on the Settings card, and resuming brings it back', async ({ page }) => {
  await onDatabase(sql => sql.unsafe(
    `insert into module_switches (name, enabled, paused_at, paused_reason) values ('webhooks', true, now(), $1::jsonb)
     on conflict (name) do update set enabled = true, paused_at = now(), paused_reason = $1::jsonb`,
    [JSON.stringify([{ kind: 'errors', count: 12 }])]
  ))
  try {
    const health = await (await page.request.get('/api/modules/health')).json() as { module: string, state: string, healthy: boolean }[]
    expect(health.find(row => row.module === 'webhooks')).toMatchObject({ state: 'paused', healthy: false })
    expect(health.find(row => row.module === 'realtime')).toMatchObject({ state: 'on', healthy: true })

    await page.goto('/modules')
    await expect(page.getByTestId('module-health-webhooks')).toContainText('Webhooks')
    await expect(page.getByTestId('module-health-webhooks')).toContainText('paused after repeated failures')

    await page.goto('/settings#modules')
    const alert = page.getByTestId('module-paused-webhooks')
    await expect(alert).toContainText('Webhooks is paused')
    await expect(alert).toContainText('12 errors in its tasks and jobs')
    await expect(page.getByTestId('module-paused-realtime')).toHaveCount(0)
    await expectAccessible(page)

    // Asked first; cancelling changes nothing.
    await page.getByTestId('module-resume-webhooks').click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Resume Webhooks?')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(alert).toBeVisible()

    await page.getByTestId('module-resume-webhooks').click()
    await page.getByRole('dialog').getByRole('button', { name: 'Resume' }).click()
    await expect(page.getByText('Webhooks is resumed').first()).toBeVisible()
    await expect(alert).toHaveCount(0)
    await expect(page.getByTestId('module-switches').getByRole('switch', { name: 'Webhooks' })).toBeChecked()

    const resumed = await (await page.request.get('/api/modules/health')).json() as { module: string, state: string }[]
    expect(resumed.find(row => row.module === 'webhooks')?.state).toBe('on')
    const audit = await (await page.request.get('/api/audit?action=modules.resume')).json() as { items: { action: string, targetId: string }[] }
    expect(audit.items.some(entry => entry.action === 'modules.resume' && entry.targetId === 'webhooks')).toBe(true)
    // Resuming what is not paused changes nothing.
    expect((await page.request.post('/api/settings/modules/webhooks/resume')).ok()).toBe(true)
    expect((await page.request.post('/api/settings/modules/audit/resume')).status()).toBe(422)
  } finally {
    await onDatabase(sql => sql.unsafe('update module_switches set paused_at = null, paused_reason = null where name = \'webhooks\''))
  }
})
