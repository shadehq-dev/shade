import { expect, test } from '../test.ts'
import { createDb } from '@shadestack/core/db'
import { testDatabaseUrl } from '../../scripts/test-database.mjs'
import { testRedisUrl } from '../../scripts/test-redis.mjs'
import { createRedisPorts } from '../../apps/api/src/redis/driver.ts'
import { toasts } from '../helpers.ts'
import { e2eDatabaseName, e2eRedisPrefix } from '../servers.ts'

/**
 * What the sandbox's watchdog leaves when a module used too much CPU (decision 0011): switched off, with the reason,
 * announced to every container (the `packages` message, decision 0007 point 3), as `stopUntrustedModule` does. Written
 * to the e2e database directly and announced on the run's Redis; `stopUntrustedModule` itself is tested in
 * untrusted.test.ts.
 */
async function stopLikeTheWatchdog(name: string, reason: string): Promise<void> {
  // This worker's server's database (servers.ts), on the run's Postgres server as server.ts chose it.
  const url = new URL(process.env.E2E_DATABASE_URL ?? testDatabaseUrl())
  url.pathname = `/${e2eDatabaseName(url.pathname.slice(1), test.info().parallelIndex)}`
  const db = createDb(url.toString(), { max: 1 })
  try {
    await db.$client.unsafe('update modules set enabled = false where name = $1', [name])
    await db.$client.unsafe('update untrusted_modules set stopped_reason = $2, updated_at = now() where name = $1', [name, reason])
  } finally {
    await db.$client.end()
  }
  // The server's Redis and its keys' prefix, as server.ts chose them: without the prefix the message reaches no server.
  const redis = createRedisPorts(process.env.E2E_REDIS_URL ?? testRedisUrl(), { prefix: e2eRedisPrefix(test.info().parallelIndex), name: 'shade-e2e-watchdog' })
  try {
    await redis.ports.messages.publish('packages', { kind: 'disabled' })
  } finally {
    await redis.close()
  }
}

/*
 * Untrusted modules (decision 0011): allowed by an admin, checked, consented to, installed switched off, set up and
 * switched on; then it answers visitors from the sandbox (workerd), keeping its own data; finally removed.
 */
test('uploads a module, consents, runs it in the sandbox and removes it', async ({ page }) => {
  // Start clean, whatever an earlier run left.
  await page.request.post('/api/packages/catalog/greeter/turn-off')
  await page.request.post('/api/packages/untrusted/greeter/remove', { data: { confirm: 'greeter' } })
  await page.request.put('/api/packages/untrusted/settings', { data: { allowUntrusted: false } })

  await page.goto('/modules')
  const uploads = page.getByTestId('plugin-uploads')
  await expect(uploads.getByRole('button', { name: 'Upload a module' })).toHaveCount(0)
  await uploads.getByRole('switch', { name: 'Allow untrusted modules' }).click()
  await expect(uploads.getByText('Only upload modules you trust')).toBeVisible()

  // The file is checked, then the consent shows what it asks for.
  await uploads.getByTestId('plugin-upload-input').setInputFiles('fixtures/greeter.shade-module.json')
  const consent = page.getByRole('dialog', { name: 'Install greeter?' })
  await expect(consent.getByText('Nobody has checked this module\'s code.')).toBeVisible()
  await expect(consent.getByText('Keep its own data')).toBeVisible()
  // Generated from its capabilities declaration (decision 0011): its route under http.
  await expect(consent.getByTestId('plugin-install-capability-http')).toContainText('GET /greet (public)')
  await expect(consent.getByTestId('plugin-install-trust')).toContainText('An untrusted module: it runs in the sandbox')
  await expect(consent.getByRole('button', { name: 'Install' })).toBeDisabled()
  // It stays untrusted, so a checkbox confirms it, not its name (Dimitri, 17 November 2026).
  await expect(consent.getByTestId('plugin-install-name')).toHaveCount(0)
  await consent.getByTestId('plugin-install-accept').click()
  await consent.getByRole('button', { name: 'Install' }).click()

  // Installed, switched off, and it needs its greeting first.
  const card = page.getByTestId('plugin-greeter')
  // Its trust badge (decision 0011): untrusted, from a sandbox package nobody signed.
  await expect(card.getByTestId('plugin-trust')).toHaveText('Untrusted')
  await expect(card.getByTestId('plugin-trust')).toHaveAccessibleName('Untrusted: This module runs in a sandbox and can only do what you agreed to when installing it.')
  await expect(card.getByText('Needs setup')).toBeVisible()
  expect((await page.request.get('/api/v1/account/greeter/greet')).status()).toBe(404)

  // Its settings page (navigation rework N1), then back to the Modules screen.
  await card.getByRole('link', { name: 'Settings' }).click()
  const settings = page.getByTestId('module-settings-form')
  await settings.getByLabel('Greeting').fill('Hoi')
  await settings.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Settings saved').first()).toBeVisible()
  await page.goto('/modules')
  await expect(card.getByText('Needs setup')).toHaveCount(0)
  await card.getByRole('switch', { name: 'Greeter on' }).click()
  await expect(card.getByText('On', { exact: true })).toBeVisible()
  // Its settings in the sidebar, under its name: it has no title text of its own.
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Greeter', exact: true })).toBeVisible()

  // A visitor's request runs in the sandbox; the module keeps its own count.
  const first = await (await page.request.get('/api/v1/account/greeter/greet?name=Ann')).json()
  const second = await page.request.get('/api/v1/account/greeter/greet?name=Bob')
  expect(first).toEqual({ message: 'Hoi, Ann', count: 1 })
  expect(await second.json()).toEqual({ message: 'Hoi, Bob', count: 2 })
  // Data only, under the API's policy that loads and runs nothing.
  expect(second.headers()['content-type']).toMatch(/^application\/json/)
  expect(second.headers()['content-security-policy']).toContain('default-src \'none\'')

  // Stopped by the sandbox for using too much CPU: switched off, with the reason; switching on clears it.
  const reason = 'it used 95% CPU for a minute (the limit is 50%)'
  await stopLikeTheWatchdog('greeter', reason)
  // The server re-reads at once on the message (its 5-second re-read would catch a lost one): its catalog says so.
  const catalog = async () => (await (await page.request.get('/api/packages/catalog')).json() as { name: string, untrusted: { stoppedReason: string | null } | null }[])
  await expect.poll(async () => (await catalog()).find(plugin => plugin.name === 'greeter')?.untrusted?.stoppedReason, { timeout: 20_000 }).toBe(reason)
  await page.reload()
  await expect(card.getByTestId('plugin-stopped')).toHaveText('Stopped by SHADE because it used too much CPU or memory. Switch it on again once it is fixed.')
  await expect(card.getByRole('switch', { name: 'Greeter on' })).not.toBeChecked()
  await card.getByRole('switch', { name: 'Greeter on' }).click()
  await expect(card.getByRole('switch', { name: 'Greeter on' })).toBeChecked()
  await expect(card.getByTestId('plugin-stopped')).toHaveCount(0)

  // Off, then removed with everything it stored.
  await card.getByRole('switch', { name: 'Greeter on' }).click()
  const off = page.getByRole('dialog', { name: 'Switch Greeter off?' })
  await off.getByRole('button', { name: 'Switch off' }).click()
  await expect(card.getByRole('switch', { name: 'Greeter on' })).not.toBeChecked()
  expect((await page.request.get('/api/v1/account/greeter/greet')).status()).toBe(404)

  await card.getByRole('button', { name: 'Remove' }).click()
  const remove = page.getByRole('dialog', { name: 'Remove Greeter?' })
  await remove.getByLabel('Type greeter to confirm').fill('greeter')
  await remove.getByRole('button', { name: 'Remove' }).click()
  await expect(page.getByTestId('plugin-greeter')).toHaveCount(0)

  await page.request.put('/api/packages/untrusted/settings', { data: { allowUntrusted: false } })
})

/*
 * Signed sandbox packages (decision 0011): with untrusted modules off, one signed with a key the instance trusts can still be
 * uploaded; the consent says who signed it, and so does its card.
 */
test('installs a module signed with a trusted key while uploads are off', async ({ page }) => {
  await page.request.post('/api/packages/untrusted/greeter-signed/remove', { data: { confirm: 'greeter-signed' } })
  await page.request.put('/api/packages/untrusted/settings', { data: { allowUntrusted: false } })

  await page.goto('/modules')
  const uploads = page.getByTestId('plugin-uploads')
  await expect(uploads.getByTestId('plugin-uploads-signed')).toContainText('shade-tests')
  // An unsigned file is refused while untrusted modules are off.
  await uploads.getByTestId('plugin-upload-input').setInputFiles('fixtures/greeter.shade-module.json')
  await expect(page.getByText('Untrusted modules are not allowed on this setup', { exact: true })).toBeVisible()

  await uploads.getByTestId('plugin-upload-input').setInputFiles('fixtures/greeter-signed.shade-module.json')
  const consent = page.getByRole('dialog', { name: 'Install greeter-signed?' })
  await expect(consent.getByTestId('plugin-install-signature')).toContainText('Signed by shade-tests, a key this setup trusts.')
  await consent.getByTestId('plugin-install-accept').click()
  await consent.getByRole('button', { name: 'Install' }).click()

  const card = page.getByTestId('plugin-greeter-signed')
  // Its trust badge says it stays untrusted, and its popover who signed it (decision 0011).
  await expect(card.getByTestId('plugin-trust')).toHaveText('Untrusted')
  await card.getByTestId('plugin-trust').click()
  await expect(page.getByTestId('plugin-trust-meaning')).toContainText('This module runs in a sandbox and can only do what you agreed to when installing it.')
  await expect(page.getByTestId('plugin-trust-meaning')).toContainText('Signed by shade-tests.')
  await page.keyboard.press('Escape')
  await card.getByRole('button', { name: 'Remove' }).click()
  const remove = page.getByRole('dialog', { name: 'Remove Greeter signed?' })
  await remove.getByLabel('Type greeter-signed to confirm').fill('greeter-signed')
  await remove.getByRole('button', { name: 'Remove' }).click()
  await expect(card).toHaveCount(0)
})

/*
 * Admin pages described with fields (decision 0011): an untrusted module's page in the sidebar, a form SHADE renders;
 * what is saved lands in the module's own kv.
 */
test('shows the admin page of an uploaded module and keeps what is saved for the module', async ({ page }) => {
  const plugin = {
    format: 1,
    formatVersion: 2,
    name: 'stations',
    version: '1.0.0',
    description: 'Weather stations',
    capabilities: { kv: { data: { personal: 'none', purpose: 'The station it shows' } }, adminPages: {} },
    adminPages: [{
      slug: 'settings',
      title: { en: 'Weather stations', nl: 'Weerstations' },
      icon: 'i-lucide-map-pin',
      fields: [{ kind: 'text', name: 'station', label: 'Station', required: true }]
    }],
    code: 'export default { fetch() { return Response.json({}) } }'
  }
  await page.request.post('/api/packages/catalog/stations/turn-off')
  await page.request.post('/api/packages/untrusted/stations/remove', { data: { confirm: 'stations' } })
  await page.request.put('/api/packages/untrusted/settings', { data: { allowUntrusted: true } })
  expect((await page.request.post('/api/packages/untrusted', { data: { file: plugin, confirm: 'stations' } })).status()).toBe(201)
  expect((await page.request.put('/api/packages/catalog/stations/enabled', { data: { enabled: true } })).ok()).toBe(true)

  await page.goto('/modules')
  await page.getByRole('navigation').getByRole('link', { name: 'Weather stations' }).click()
  await expect(page).toHaveURL(/\/module-pages\/stations\/settings$/)
  const form = page.getByTestId('plugin-page')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(toasts(page).getByText('Could not save', { exact: true })).toBeVisible()
  await form.getByLabel('Station').fill('De Bilt')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(toasts(page).getByText('Saved', { exact: true })).toBeVisible()

  const stored = await (await page.request.get('/api/packages/untrusted/stations/export')).json() as { data: Record<string, unknown> }
  expect(stored.data['admin:settings']).toEqual({ station: 'De Bilt' })

  // Another admin saves the page meanwhile (the concurrency pass): this one's save is refused, said, and reloaded.
  const theirs = await (await page.request.get('/api/packages/untrusted/stations/pages/settings')).json() as { updatedAt: string }
  expect((await page.request.put('/api/packages/untrusted/stations/pages/settings', { data: { values: { station: 'Eelde' }, baseUpdatedAt: theirs.updatedAt } })).ok()).toBe(true)
  await form.getByLabel('Station').fill('Vlissingen')
  await form.getByRole('button', { name: 'Save' }).click()
  const changed = page.getByTestId('plugin-page-changed')
  await expect(changed).toContainText('Someone else changed this meanwhile')
  await changed.getByRole('button', { name: 'Reload' }).click()
  await expect(changed).toHaveCount(0)
  await expect(form.getByLabel('Station')).toHaveValue('Eelde')

  await page.request.post('/api/packages/catalog/stations/turn-off')
  await page.request.post('/api/packages/untrusted/stations/remove', { data: { confirm: 'stations' } })
  await page.request.put('/api/packages/untrusted/settings', { data: { allowUntrusted: false } })
})

/*
 * An untrusted module's SVG and cache headers (decision 0013 point 18), through the real sandbox: its public GET route
 * declares a cache and answers an SVG with a script and headers of its own; SHADE sets the cache and the SVG's policy,
 * and passes on none of the module's own headers.
 */
test('serves an untrusted plugin\'s SVG with its declared cache and a policy that runs no script', async ({ page }) => {
  const code = [
    'export default {',
    '  fetch(request) {',
    '    const path = new URL(request.url).pathname',
    '    const own = { "cache-control": "public, max-age=31536000", "cdn-cache-control": "max-age=31536000", "content-security-policy": "script-src *" }',
    '    if (path === "/card") return new Response("<svg xmlns=\\"http://www.w3.org/2000/svg\\"><script>alert(1)</script><text>hi</text></svg>", { headers: { ...own, "content-type": "image/svg+xml" } })',
    '    return Response.json({ count: 1 }, { headers: own })',
    '  }',
    '}'
  ].join('\n')
  const plugin = {
    format: 1,
    formatVersion: 2,
    name: 'cards',
    version: '1.0.0',
    description: 'Cards',
    capabilities: { http: {} },
    routes: [
      { method: 'GET', path: '/card', auth: 'public', rateLimit: { limit: 100, windowMs: 60_000 }, cache: { maxAgeSeconds: 300, staleWhileRevalidateSeconds: 60 } },
      { method: 'GET', path: '/count', auth: 'public', rateLimit: { limit: 100, windowMs: 60_000 } }
    ],
    code
  }
  await page.request.post('/api/packages/catalog/cards/turn-off')
  await page.request.post('/api/packages/untrusted/cards/remove', { data: { confirm: 'cards' } })
  await page.request.put('/api/packages/untrusted/settings', { data: { allowUntrusted: true } })
  // The consent shows the route's cache in its line.
  const checked = await (await page.request.post('/api/packages/untrusted/check', { data: { file: plugin } })).json() as { capabilityConsent?: { name: string, lines: string[] }[] }
  expect(JSON.stringify(checked)).toContain('GET /card (public, cached 300 s, stale 60 s)')
  expect((await page.request.post('/api/packages/untrusted', { data: { file: plugin, confirm: 'cards' } })).status()).toBe(201)
  expect((await page.request.put('/api/packages/catalog/cards/enabled', { data: { enabled: true } })).ok()).toBe(true)

  // The sandbox follows within seconds.
  await expect.poll(async () => (await page.request.get('/api/v1/account/cards/card')).status(), { timeout: 15_000 }).toBe(200)
  const card = await page.request.get('/api/v1/account/cards/card')
  expect(card.headers()['content-type']).toBe('image/svg+xml')
  expect(card.headers()['content-security-policy']).toBe('default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; frame-ancestors \'none\'; sandbox')
  expect(card.headers()['x-content-type-options']).toBe('nosniff')
  expect(card.headers()['cache-control']).toBe('public, max-age=300, stale-while-revalidate=60')
  expect(card.headers()['cdn-cache-control']).toBeUndefined()

  const count = await page.request.get('/api/v1/account/cards/count')
  expect(await count.json()).toEqual({ count: 1 })
  expect(count.headers()['cache-control']).toBe('no-store')
  expect(count.headers()['content-security-policy']).toBe('default-src \'none\'; frame-ancestors \'none\'')
  expect(count.headers()['cdn-cache-control']).toBeUndefined()

  await page.request.post('/api/packages/catalog/cards/turn-off')
  await page.request.post('/api/packages/untrusted/cards/remove', { data: { confirm: 'cards' } })
  await page.request.put('/api/packages/untrusted/settings', { data: { allowUntrusted: false } })
})
