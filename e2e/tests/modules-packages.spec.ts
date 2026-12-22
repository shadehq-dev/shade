import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '../test.ts'
import { toasts } from '../helpers.ts'
import { e2eAuthFile } from '../servers.ts'
import { PACKAGE_TEST_KEY } from '../fixtures/trusted-keys.ts'

/*
 * Server packages of trusted modules (decision 0011). e2e/server.ts installs `dev-probe` 0.0.1, signed by a key the test
 * instance trusts, before the API starts: the API (the production build) loads it on the API's own SDK, so its route
 * answers, and the admin shows its screen, compiled into the package and loaded at runtime (roadmap 15.3). The admin
 * then uploads 0.0.2: checked, consented to as trusted, waiting for a restart.
 */

const fixture = (name: string) => `fixtures/${name}`

/** The probe module's links sit in the Probe group of the Content view: opens it. */
async function openProbeGroup(page: Page) {
  await page.getByTestId('work-nav').getByRole('button', { name: 'Content', exact: true }).click()
  await page.getByRole('button', { name: 'Probe', exact: true }).click()
}

test('an installed package’s admin screen loads at runtime, with its texts, components, classes and styles', async ({ page }) => {
  await page.goto('/')
  // Its sidebar entry, with the label from its own texts.
  await openProbeGroup(page)
  await page.getByRole('link', { name: 'Probe', exact: true }).click()
  await expect(page).toHaveURL(/\/modules\/dev-probe\/probe$/)
  const probe = page.getByTestId('dev-probe-page')
  // Its own component, its texts, and its route's answer through the admin's useFetch.
  await expect(probe.getByTestId('dev-probe-answer')).toHaveText('The route says: from a folder')
  await expect(page.getByText('Probe page').first()).toBeVisible()
  // Its Tailwind classes (one the admin itself doesn't use) and its scoped style.
  await expect(probe).toHaveCSS('color', 'oklch(0.525 0.223 3.958)')
  await expect(probe).toHaveCSS('border-top-style', 'dashed')
  // Nuxt UI's button and toast, the admin's own.
  await probe.getByTestId('dev-probe-ping').click()
  await expect(probe.getByTestId('dev-probe-pings')).toHaveText('1')
  // The toast's title, in the toast region: its screen-reader copy outside it holds the same text.
  await expect(toasts(page).getByText('Pong 1', { exact: true })).toBeVisible()

  // A link straight to the page works too: the admin mounts the package's pages before it gives up on the path.
  await page.goto('/modules/dev-probe/probe')
  await expect(page.getByTestId('dev-probe-answer')).toHaveText('The route says: from a folder')
})

test('an installed package’s collection has its own tables, and screens like any collection', async ({ page }) => {
  // Its tables come from the package's own migrations (roadmap 15.5); the content service writes to them.
  const title = `Probe ${Date.now()}`
  const created = await page.request.post('/api/collections/dev-probe-items', { data: { data: { title } } })
  expect(created.status()).toBe(201)

  // In the sidebar under its own group, with its texts; the list shows the entry.
  await page.goto('/')
  await openProbeGroup(page)
  await page.getByRole('link', { name: 'Probe items' }).click()
  await expect(page).toHaveURL(/\/collections\/dev-probe-items$/)
  await expect(page.getByText(title)).toBeVisible()
})

/*
 * Trust made visible (decision 0011): the instance's trust above the list, and each module's badge, as SHADE worked
 * them out.
 */
test('shows the instance’s trust and each module’s trust badge', async ({ page }) => {
  await page.goto('/modules')
  const trust = page.getByTestId('instance-trust')
  // First what trusted and untrusted mean, and what runs, in plain words.
  await expect(trust.getByTestId('instance-trust-summary')).toHaveText('Trusted modules run with full access to this setup. Untrusted modules run in a sandbox and can only do what you agreed to when installing them.')
  await expect(trust.getByTestId('instance-trust-counts')).toHaveText(/^Running now: \d+ trusted, \d+ untrusted\.$/)
  await expect(trust.getByTestId('instance-trust-untrusted')).toHaveText(/^Untrusted modules are (not )?allowed on this setup\./)

  // The keys, approvals and development folders are technical details, closed until opened.
  const [name, publicKey] = PACKAGE_TEST_KEY.split(/=(.*)/s) as [string, string]
  const fingerprint = createHash('sha256').update(Buffer.from(publicKey, 'base64')).digest('hex').slice(0, 8)
  await expect(trust.getByTestId('instance-trust-keys')).toBeHidden()
  await trust.getByRole('button', { name: 'Technical details' }).click()
  await expect(trust.getByText('For checking who signed a module, or why a module is not trusted.')).toBeVisible()
  // Each trusted key by its name and fingerprint, never the key itself.
  await expect(trust.getByTestId('instance-trust-keys')).toContainText(`${name} ${fingerprint}`)
  await expect(trust.getByTestId('instance-trust-keys')).not.toContainText(publicKey)
  expect(await (await page.request.get('/api/packages/trust')).text()).not.toContain(publicKey)
  // The test instance has approvals switched on (SHADE_PACKAGE_APPROVAL, e2e/server.ts; modules-approvals.spec.ts).
  await expect(trust.getByTestId('instance-trust-approvals')).toContainText('On')
  await expect(trust.getByTestId('instance-trust-development')).toContainText('None')
  // Approved packages' hashes are listed here; none is approved on this server now.
  await expect(trust.getByTestId('instance-trust-hashes')).toHaveCount(0)

  // The installed package's badge says Trusted; what that means, and who signed it, on a tap or click.
  const badge = page.getByTestId('plugin-dev-probe').getByTestId('plugin-trust')
  await expect(badge).toHaveText('Trusted')
  await expect(badge).toHaveAccessibleName('Trusted: This module runs with full access to this setup.')
  await badge.click()
  const meaning = page.getByTestId('plugin-trust-meaning')
  await expect(meaning).toContainText('This module runs with full access to this setup.')
  await expect(meaning).toContainText('Signed by shade-tests-packages.')
  // Only the plain sentence and who signed it: no hash in the popover.
  await expect(meaning).not.toContainText('hash')
})

/*
 * The "official" signer (decision 0019 point 6.1, batch RS6a): e2e/server.ts gives this instance's API the test
 * release key through its release-keys.json, and fixtures/official-probe-0.0.1.shade-module.json is signed by it (id
 * `main`, `kind: "package"` inside the signed bytes). It installs trusted with no operator key and no approval, and
 * the screens label the signer "Official".
 */
test('a release-signed package installs as official, and the screens label its signer Official', async ({ page }) => {
  const listed = page.waitForResponse(response => response.request().method() === 'GET' && new URL(response.url()).pathname === '/api/packages/server')
  await page.goto('/modules')
  expect((await listed).ok()).toBe(true)
  const panel = page.getByTestId('module-packages')

  await panel.getByTestId('module-packages-file').setInputFiles(fixture('official-probe-0.0.1.shade-module.json'))
  const consent = page.getByTestId('plugin-install')
  await expect(page.getByRole('dialog')).toContainText('Install official-probe?')
  // Who vouches for it: the release key of the image, labelled Official — not the operator's keys, not an approval.
  await expect(consent.getByTestId('plugin-install-signature')).toContainText('Official: signed by SHADE\'s release key (main)')
  await expect(consent).toContainText('This module will be trusted')
  await page.getByTestId('plugin-install-name').fill('official-probe')
  await page.getByTestId('plugin-install-confirm').click()

  // Installed as trusted, waiting for a restart, and the packages list shows the signer it was installed under.
  await expect(panel.getByTestId('plugin-package-official-probe')).toContainText('0.0.1')
  await expect(panel.getByTestId('plugin-package-official-probe')).toContainText('After a restart')
  await expect(panel.getByTestId('plugin-package-official-probe').getByTestId('plugin-package-signer')).toHaveText('Official: signed by SHADE\'s release key (main)')

  // Removed again, so no restart is left pending for the other specs on this server.
  await panel.getByRole('button', { name: 'Remove official-probe' }).click()
  await expect(panel.getByTestId('plugin-package-official-probe')).toHaveCount(0)
  await expect(panel.getByTestId('module-packages-restart')).toHaveCount(0)
})

test('a package installed with full access runs on the instance, and an update waits for a restart', async ({ page }) => {
  // Loaded at start from the production build, switched on: its public route answers.
  const hello = await page.request.get('/api/v1/account/dev-probe/hello')
  expect(hello.status()).toBe(200)
  expect(await hello.json()).toEqual({ hello: 'from a folder' })

  // The Modules screen asks for the catalog, trust, processes and backups before the packages: under load that can take
  // longer than an expectation waits, so the test waits for the packages to arrive.
  const listed = page.waitForResponse(response => response.request().method() === 'GET' && new URL(response.url()).pathname === '/api/packages/server')
  await page.goto('/modules')
  expect((await listed).ok()).toBe(true)
  const panel = page.getByTestId('module-packages')
  await expect(panel.getByTestId('plugin-package-dev-probe')).toContainText('0.0.1')
  await expect(panel.getByTestId('plugin-package-dev-probe')).toContainText('Running')
  await expect(panel.getByTestId('module-packages-restart')).toHaveCount(0)

  // A package changed after it was signed is refused, and nothing is installed.
  const tamperedTransport = JSON.parse(readFileSync(fixture('dev-probe-0.0.2.shade-module.json'), 'utf8')) as { manifest: Record<string, unknown>, files: Record<string, string> }
  await panel.getByTestId('module-packages-file').setInputFiles({
    name: 'tampered.shade-module.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ manifest: { ...tamperedTransport.manifest, description: 'Changed' }, files: tamperedTransport.files }))
  })
  await expect(toasts(page).getByText('This is not a SHADE server package', { exact: true })).toBeVisible()

  // A version that can do more (a route for accounts): the consent says so and marks what is new.
  await panel.getByTestId('module-packages-file').setInputFiles(fixture('dev-probe-0.0.3.shade-module.json'))
  const more = page.getByTestId('plugin-install')
  // Generated from its signed capabilities declaration (decision 0011).
  await expect(more.getByTestId('plugin-install-asks-more')).toContainText('This version asks for more than 0.0.1')
  const accounts = more.getByTestId('plugin-install-capability-accounts')
  await expect(accounts).toContainText('Accounts: it sees which account is signed in on its routes for accounts')
  await expect(accounts).toContainText('route GET /mine')
  await expect(accounts).toContainText('New')
  const http = more.getByTestId('plugin-install-capability-http')
  await expect(http).toContainText('GET /hello (public)')
  await expect(http).toContainText('GET /mine (account)')
  await expect(http.getByText('New')).toHaveCount(1)
  // And what its own actor may do (decision 0011): each grant in plain words, with its name, marked new.
  const uses = more.getByTestId('plugin-install-uses')
  await expect(uses).toContainText('Acts on its own')
  // A collection this instance doesn't have (decision 0012: no built-in posts) is named by its slug.
  await expect(uses.getByTestId('plugin-install-use-collections.posts.read')).toContainText('Read posts, drafts included')
  await expect(uses.getByTestId('plugin-install-use-collections.posts.read')).toContainText('New')
  await expect(uses.getByTestId('plugin-install-use-media.update')).toContainText('Change media in the library: replace and crop its files')
  await expect(uses.getByTestId('plugin-install-use-media.update')).toContainText('media.update')
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(more).toHaveCount(0)

  // The update: the consent says it will be trusted, and installing waits for the box to be ticked.
  await panel.getByTestId('module-packages-file').setInputFiles(fixture('dev-probe-0.0.2.shade-module.json'))
  const consent = page.getByTestId('plugin-install')
  await expect(page.getByRole('dialog')).toContainText('Update dev-probe?')
  await expect(consent).toContainText('(now 0.0.1)')
  await expect(consent).toContainText('Signed by shade-tests-packages')
  await expect(consent).toContainText('This module will be trusted')
  // What it may do, in plain words (decision 0011): the same as 0.0.1, so nothing is marked new.
  const capabilities = consent.getByTestId('plugin-install-capabilities')
  await expect(capabilities.getByTestId('plugin-install-trust')).toContainText('A trusted module: it runs inside SHADE')
  await expect(capabilities.getByTestId('plugin-install-capability-http')).toContainText('Routes on its own addresses: for anyone on the internet')
  await expect(capabilities.getByTestId('plugin-install-capability-http')).toContainText('GET /hello (public)')
  await expect(capabilities.getByTestId('plugin-install-capability-http')).not.toContainText('New')
  await expect(capabilities.getByTestId('plugin-install-capability-accounts')).toHaveCount(0)
  await expect(consent.getByTestId('plugin-install-uses')).toHaveCount(0)
  await expect(capabilities.getByTestId('plugin-install-asks-more')).toHaveCount(0)
  // Where it shows in the admin besides its pages (decision 0012): nowhere, as its signed list says.
  await expect(consent.getByTestId('plugin-install-places')).toContainText('Only on its own pages.')
  await expect(page.getByTestId('plugin-install-confirm')).toBeDisabled()
  await page.getByTestId('plugin-install-name').fill('dev-probe')
  await page.getByTestId('plugin-install-confirm').click()

  await expect(panel.getByTestId('plugin-package-dev-probe')).toContainText('0.0.2')
  await expect(panel.getByTestId('plugin-package-dev-probe')).toContainText('After a restart')
  const restart = panel.getByTestId('module-packages-restart')
  await expect(restart).toContainText('waiting for a restart')

  // This test instance isn't production, so the API asks for a restart by hand instead of stopping itself.
  await restart.getByRole('button', { name: 'Restart now' }).click()
  await expect(toasts(page).getByText('Restart SHADE yourself', { exact: true })).toBeVisible()
  // Until then, 0.0.1 keeps running.
  expect(await (await page.request.get('/api/v1/account/dev-probe/hello')).json()).toEqual({ hello: 'from a folder' })

  // The version it replaced is kept (batch UP2): going back to it shows its consent, since e2e/server.ts recorded no
  // capability states for 0.0.1 that could be restored as they were; after that, 0.0.2 is the one kept.
  const kept = panel.getByTestId('plugin-package-dev-probe').getByTestId('plugin-package-kept')
  await expect(kept).toHaveText('Go back to 0.0.1')
  await kept.click()
  await expect(page.getByTestId('plugin-install')).toContainText('Signed by shade-tests-packages')
  await page.getByTestId('plugin-install-name').fill('dev-probe')
  await page.getByTestId('plugin-install-confirm').click()
  await expect(toasts(page).getByText('dev-probe switches to 0.0.1 after the next restart', { exact: true })).toBeVisible()
  await expect(panel.getByTestId('plugin-package-dev-probe')).toContainText('0.0.1')
  await expect(kept).toHaveText('Go forward to 0.0.2')

  // Removing it also waits for a restart.
  await panel.getByRole('button', { name: 'Remove dev-probe' }).click()
  await expect(panel.getByTestId('plugin-package-dev-probe')).toHaveCount(0)
  await expect(restart).toBeVisible()
})

test('an installed package the API left out at start says why, in English and in Dutch', async ({ page, browser }) => {
  // e2e/server.ts installs tampered-probe, changed after it was signed: the API started without it.
  await page.goto('/modules')
  const panel = page.getByTestId('module-packages')
  const item = panel.getByTestId('plugin-package-tampered-probe')
  await expect(item).toContainText('Not running')
  const why = item.getByTestId('plugin-package-left-out')
  await expect(why).toContainText('SHADE left it out when it started: it is not signed with a key this setup trusts, or it was changed after it was signed.')
  // The API's own details, as in its log.
  await expect(why).toContainText('Not signed by shade-tests-packages as it is now')
  // The package that runs says nothing of the kind.
  await expect(panel.getByTestId('plugin-package-dev-probe').getByTestId('plugin-package-left-out')).toHaveCount(0)

  const context = await browser.newContext({ storageState: e2eAuthFile(test.info().parallelIndex), locale: 'nl-NL' })
  try {
    const dutch = await context.newPage()
    await dutch.goto('/modules')
    const dutchItem = dutch.getByTestId('plugin-package-tampered-probe')
    await expect(dutchItem).toContainText('Draait niet')
    await expect(dutchItem.getByTestId('plugin-package-left-out')).toContainText('SHADE heeft het bij het starten overgeslagen: het is niet ondertekend met een sleutel die deze installatie vertrouwt')
  } finally {
    await context.close()
  }
})

test('a plugin that builds on another: its consent names both plugins and the shared collections it uses, and it is left out at start while the other is missing (decision 0012)', async ({ page }) => {
  await page.goto('/modules')
  const panel = page.getByTestId('module-packages')

  // e2e/server.ts installs needs-probe, which requires a module that is not installed: the API started without it.
  const needs = panel.getByTestId('plugin-package-needs-probe')
  await expect(needs).toContainText('Not running')
  await expect(needs.getByTestId('plugin-package-left-out')).toContainText('SHADE left it out when it started: a module it builds on is missing, of a version it doesn’t work with, left out itself or no longer shares what it uses')
  await expect(needs.getByTestId('plugin-package-left-out')).toContainText('Module "needs-probe" requires "absent-probe" ^1.0.0, which is not installed')

  // Before the module it builds on is installed, it can't be: the refusal names both.
  await panel.getByTestId('module-packages-file').setInputFiles(fixture('reader-0.1.0.shade-module.json'))
  await expect(toasts(page).getByText('reader requires shelf ^1.0.0: install shelf first')).toBeVisible()
  await expect(page.getByTestId('plugin-install')).toHaveCount(0)

  // The module it builds on says on its own consent which collections it shares.
  await panel.getByTestId('module-packages-file').setInputFiles(fixture('shelf-1.2.0.shade-module.json'))
  const shelf = page.getByTestId('plugin-install')
  await expect(shelf.getByTestId('plugin-install-capability-sharedCollections')).toContainText('Shares these collections with modules that build on it')
  await expect(shelf.getByTestId('plugin-install-capability-sharedCollections')).toContainText('shelf-items')
  await page.getByTestId('plugin-install-name').fill('shelf')
  await page.getByTestId('plugin-install-confirm').click()
  await expect(panel.getByTestId('plugin-package-shelf')).toContainText('1.2.0')

  // Now the consent names the module it builds on, its version, and the shared collections its own actor uses.
  await panel.getByTestId('module-packages-file').setInputFiles(fixture('reader-0.1.0.shade-module.json'))
  const reader = page.getByTestId('plugin-install')
  const requires = reader.getByTestId('plugin-install-requires-shelf')
  await expect(requires).toContainText('shelf ^1.0.0 (installed: 1.2.0)')
  await expect(requires).toContainText('Uses these collections it shares: shelf-items')
  await expect(reader.getByTestId('plugin-install-requires')).toContainText('they can’t be switched off, uninstalled or updated to a version it doesn’t work with while it is on')
  const read = reader.getByTestId('plugin-install-use-collections.shelf-items.read')
  await expect(read).toContainText('Read shelf-items, drafts included (shared by the shelf module)')
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(reader).toHaveCount(0)

  // Back to before shelf, then both chosen at once (batch UP2): one consent screen each, installed together.
  await panel.getByRole('button', { name: 'Remove shelf' }).click()
  await expect(panel.getByTestId('plugin-package-shelf')).toHaveCount(0)
  await panel.getByTestId('module-packages-file').setInputFiles([fixture('shelf-1.2.0.shade-module.json'), fixture('reader-0.1.0.shade-module.json')])
  const first = page.getByTestId('plugin-install')
  await expect(first).toContainText('Package 1 of 2')
  await page.getByTestId('plugin-install-name').fill('shelf')
  await page.getByRole('button', { name: 'Agree and go on' }).click()
  await expect(page.getByTestId('plugin-install')).toContainText('Package 2 of 2')
  await expect(page.getByTestId('plugin-install-requires-shelf')).toContainText('shelf ^1.0.0')
  await page.getByTestId('plugin-install-name').fill('reader')
  await page.getByTestId('plugin-install-confirm').click()
  await expect(toasts(page).getByText('2 packages installed', { exact: true })).toBeVisible()
  await expect(panel.getByTestId('plugin-package-shelf')).toContainText('1.2.0')
  await expect(panel.getByTestId('plugin-package-reader')).toContainText('0.1.0')

  // Back to what the other tests expect.
  await panel.getByRole('button', { name: 'Remove reader' }).click()
  await expect(panel.getByTestId('plugin-package-reader')).toHaveCount(0)
  await panel.getByRole('button', { name: 'Remove shelf' }).click()
  await expect(panel.getByTestId('plugin-package-shelf')).toHaveCount(0)
})
