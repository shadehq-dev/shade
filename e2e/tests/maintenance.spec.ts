import { expect, test } from '../test.ts'
import { expectAccessible } from '../a11y.ts'

/*
 * Maintenance mode (decision 0002 point 16): an admin switches it on in Settings with a message, after a question. Admins keep
 * working under a banner; visitors get 503 with the message and `Retry-After: 120`; an editor who signs in gets the
 * "back soon" screen with the message, until an admin switches it off from the banner.
 */
test('closes the instance from Settings: admins work under the banner, an editor gets "back soon", visitors 503', async ({ page, browser }) => {
  const stamp = Date.now()
  const email = `ed-maintenance-${stamp}@voorbeeld.test`
  const password = `maintenance-test-password-${stamp}`
  expect((await page.request.post('/api/team', { data: { email, name: 'Ed Maintenance', role: 'editor', password } })).ok()).toBe(true)
  const message = 'We zijn om 12:00 terug.'

  try {
    await page.goto('/settings#maintenance')
    const card = page.getByTestId('maintenance-switch')
    await expect(card).toBeVisible()
    await expectAccessible(page)
    await card.getByLabel('Message').fill(message)

    // Asked first; cancelling changes nothing.
    await card.getByRole('button', { name: 'Switch on' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Switch maintenance mode on?')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    expect(await (await page.request.get('/api/maintenance')).json()).toMatchObject({ on: false })

    await card.getByRole('button', { name: 'Switch on' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Switch on' }).click()
    await expect(page.getByText('Maintenance mode is on').first()).toBeVisible()
    await expect(card.getByTestId('maintenance-state')).toContainText('On since')

    // The banner, on every screen, for the admin who keeps working.
    await page.goto('/')
    const banner = page.getByTestId('maintenance-banner')
    await expect(banner).toContainText('Maintenance mode is on')
    await expect(banner).toContainText(message)
    await expectAccessible(page)
    await page.goto('/media')
    await expect(page.getByTestId('maintenance-banner')).toBeVisible()

    // Visitors: 503 with the message; the health check stays 200 and says so.
    const visitor = await page.request.post('/api/v1/user/forms/00000000-0000-4000-8000-000000000001/submit', { data: {}, headers: { 'x-forwarded-for': '203.0.113.91' } })
    expect(visitor.status()).toBe(503)
    expect(visitor.headers()['retry-after']).toBe('120')
    expect(await visitor.json()).toMatchObject({ error: { code: 'UNAVAILABLE', key: 'api.errors.maintenance', params: { message } } })
    const health = await page.request.get('/health')
    expect(health.status()).toBe(200)
    expect(await health.json()).toMatchObject({ checks: { maintenance: 'on' } })

    // An editor signs in and gets "back soon" with the message, also when they try again.
    const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.92' } })
    const ed = await context.newPage()
    await ed.goto('/login')
    await ed.getByLabel('Email').fill(email)
    await ed.getByLabel('Password').fill(password)
    await ed.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(ed).toHaveURL(/\/maintenance$/)
    const screen = ed.getByTestId('maintenance-screen')
    await expect(screen.getByRole('heading', { name: 'Back soon' })).toBeVisible()
    await expect(screen.getByTestId('maintenance-message')).toHaveText(message)
    await expectAccessible(ed)
    await ed.goto('/media')
    await expect(ed).toHaveURL(/\/maintenance$/)
    await screen.getByRole('button', { name: 'Try again' }).click()
    await expect(ed).toHaveURL(/\/maintenance$/)

    // The admin switches it off from the banner; the editor's next try enters the admin.
    await page.getByTestId('maintenance-banner').getByRole('button', { name: 'Switch off' }).click()
    await expect(page.getByText('Maintenance mode is off').first()).toBeVisible()
    await expect(page.getByTestId('maintenance-banner')).toHaveCount(0)
    await ed.getByTestId('maintenance-try-again').click()
    await expect(ed).not.toHaveURL(/\/maintenance/)
    await expect(ed.getByRole('link', { name: 'Media' }).first()).toBeVisible()
    await context.close()

    // Each switch is in the audit log.
    const audit = await (await page.request.get('/api/audit', { params: { targetType: 'maintenance', perPage: 10 } })).json() as { items: { action: string }[] }
    expect(audit.items.slice(0, 2).map(item => item.action)).toEqual(['maintenance.off', 'maintenance.on'])
  } finally {
    await page.request.put('/api/maintenance', { data: { on: false } })
  }
})
