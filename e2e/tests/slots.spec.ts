import { expectAccessible } from '../a11y.ts'
import { e2eAuthFile, e2eBaseUrl } from '../servers.ts'
import { expect, test, type Browser, type Page } from '../test.ts'
import { createTeamMember, openSection, signIn } from '../helpers.ts'

/*
 * Where modules appear in the admin (decision 0012), with core's slot-probe fixture installed as a package
 * (e2e/server.ts): a widget for every editor, one for admins, one that always throws; panels beside the notes'
 * editor for admins (core's collection; decision 0012: the only built-in one), one of them always throwing; settings sections (admins only, always), one always throwing; its
 * own sidebar group with a page whose form is built from the admin host's field components. Installed switched off,
 * so no other spec sees it: switched on here, and off again at the end.
 */

/** The error log's groups of the module, as an admin reads them. */
async function moduleErrors(page: Page): Promise<{ message: string, scope: string, plugin: string, path: string, reported: string }[]> {
  return (await (await page.request.get('/api/errors?source=package:slot-probe&status=all')).json() as { items: { message: string, scope: string, plugin: string, path: string, reported: string }[] }).items
}

const stamp = Date.now()

async function signedInPage(browser: Browser, email: string, password: string, address: string): Promise<Page> {
  // From an address of its own: the sign-in rate limit counts per address.
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': address } })
  const page = await context.newPage()
  await signIn(page, email, password)
  return page
}

async function newForm(page: Page, title: string): Promise<string> {
  const created = await page.request.post('/api/collections/slot-probe-notes', { data: { data: { title } } })
  expect(created.ok()).toBe(true)
  return (await created.json() as { id: string }).id
}

// On for every test here (a failed test starts a new worker, whose afterAll switched it off), off at the end.
test.beforeEach(async ({ page }, testInfo) => {
  if (testInfo.title.startsWith('shows nothing')) return
  expect((await page.request.put('/api/packages/catalog/slot-probe/enabled', { data: { enabled: true } })).ok()).toBe(true)
})

test('shows an admin the module’s cards, and a widget that throws leaves the dashboard working, its error in the log', async ({ page }) => {
  await page.goto('/')
  const widgets = page.getByTestId('dashboard-cards')
  await expect(widgets.getByTestId('slot-probe-everyone')).toHaveText('Shown to everyone who may read the site.')
  await expect(widgets.getByTestId('slot-probe-admins')).toHaveText('Shown to admins only.')
  await expect(widgets.getByTestId('widget-slot-probe-admins')).toContainText('For admins')
  // The broken one: a notice in its place, which shows nothing of the error, and the dashboard around it as it was.
  const notice = page.getByTestId('plugin-part-failed-slot-probe-broken')
  await expect(notice).toContainText('Always broken could not be shown')
  await expect(notice).not.toContainText('on purpose')
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  await page.getByRole('link', { name: 'Media library' }).click()
  await expect(page).toHaveURL(/\/media$/)
  await page.goBack()
  await expect(page.getByTestId('slot-probe-everyone')).toBeVisible()

  // The error is the module's, in the error log, with the part it came from.
  // A browser reported it: never quoted in an alert or an email (decision 0018).
  await expect(async () => {
    expect(await moduleErrors(page)).toEqual(expect.arrayContaining([expect.objectContaining({ message: 'The slot probe widget is broken on purpose', scope: 'widget broken', plugin: 'slot-probe', path: '/', reported: 'browser' })]))
  }).toPass()

  // Its group names the Insights section: its page is a link in that section's view, the group's own name gone.
  await expect(page.getByTestId('work-nav').getByRole('button', { name: 'Insights', exact: true })).toBeVisible()
  await expect((await openSection(page, 'Insights')).getByRole('link', { name: 'Probe form', exact: true })).toBeVisible()
  await expect(page.locator('#dashboard-sidebar-default').getByText('Slot probe', { exact: true })).toHaveCount(0)
  await page.getByTestId('view-back').click()
  await page.goto('/')
  await page.waitForLoadState('networkidle')
  await expectAccessible(page)
})

test('applies a package’s stylesheet to the module’s own markup only, responsive classes and its modals included', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')
  const widget = page.getByTestId('widget-slot-probe-everyone')
  // `hidden md:block`: shown on a wide screen, although the admin's own stylesheet has `hidden` and not `md:block`.
  await expect(widget.getByTestId('slot-probe-wide')).toBeVisible()
  // In its modal too, which opens at the end of the page, in the module's own container.
  await widget.getByRole('button', { name: 'Details' }).click()
  const dialog = page.getByRole('dialog', { name: 'Probe details' })
  await expect(dialog.getByTestId('slot-probe-modal-wide')).toBeVisible()
  await expect(page.locator('#shade-plugin-portal-slot-probe[data-shade-plugin="slot-probe"]').getByRole('dialog')).toHaveCount(1)
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  // Its unscoped `body { letter-spacing: 3px }` changes nothing outside its markup: not the dashboard, not the editor.
  await expect(page.locator('body')).toHaveCSS('letter-spacing', 'normal')
  await page.goto('/media')
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  await expect(page.locator('body')).toHaveCSS('letter-spacing', 'normal')
  // A module page gets it through the layout's scope (by the route's `meta.plugin`), and so does a modal the page
  // opens with `useOverlay().create(…)`, which Nuxt UI mounts at the admin's root (the host wraps it in the scope).
  await page.goto('/plugins/slot-probe/form')
  const scope = page.locator('[data-shade-plugin="slot-probe"]')
  await expect(scope.getByTestId('slot-probe-page-wide')).toBeVisible()
  await page.getByRole('button', { name: 'Open the overlay' }).click()
  const overlay = page.getByRole('dialog', { name: 'Probe overlay' })
  await expect(overlay.getByTestId('slot-probe-overlay-wide')).toBeVisible()
  await expect(scope.getByRole('dialog', { name: 'Probe overlay' })).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(overlay).toHaveCount(0)
  // On a narrow screen, `hidden` holds.
  await page.setViewportSize({ width: 390, height: 800 })
  await page.goto('/')
  await expect(page.getByTestId('slot-probe-everyone')).toBeVisible()
  await expect(page.getByTestId('slot-probe-wide')).toBeHidden()
})

test('puts its panel beside the note editor: it reads the entry, and changes it only through the API', async ({ page }) => {
  const id = await newForm(page, `Voorbeeld ${stamp}`)
  await page.goto(`/collections/slot-probe-notes/${id}`)
  const panel = page.getByTestId('panel-slot-probe-facts')
  await expect(panel).toContainText('Probe facts')
  const title = `Voorbeeld ${stamp}`
  await expect(panel.getByTestId('slot-probe-facts')).toHaveText(`This entry's title has ${title.length} characters.`)
  // The entry it gets is read-only: writing to it changes nothing.
  await panel.getByRole('button', { name: 'Change the title here' }).click()
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue(title)
  await expect(panel.getByTestId('slot-probe-facts')).toHaveText(`This entry's title has ${title.length} characters.`)
  // Through the API, as the editor: the editor loads the entry again.
  await panel.getByRole('button', { name: 'Rename through the API' }).click()
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue(`${title} (renamed)`)
  await expect(panel.getByTestId('slot-probe-facts')).toHaveText(`This entry's title has ${title.length + 10} characters.`)
  await page.waitForLoadState('networkidle')
  await expectAccessible(page)

  // The broken panel: a notice in its place, which shows nothing of the error; the editor works on.
  const broken = page.getByTestId('plugin-part-failed-slot-probe-broken')
  await expect(broken).toContainText('Always broken panel could not be shown')
  await expect(broken).not.toContainText('on purpose')
  await expect(async () => {
    expect(await moduleErrors(page)).toEqual(expect.arrayContaining([expect.objectContaining({ message: 'The slot probe panel is broken on purpose', scope: 'panel broken', path: `/collections/slot-probe-notes/${id}`, reported: 'browser' })]))
  }).toPass()
  await expect(page.getByLabel('Title', { exact: true })).toBeEditable()

  // Other collections' editors have no panel of it.
  await page.goto('/collections/entry-probe-menu/singleton')
  await expect(page.getByLabel('Title', { exact: true }).or(page.getByRole('button', { name: /Save/ })).first()).toBeVisible()
  await expect(page.getByTestId('entry-panels')).toHaveCount(0)
})

test('gives an admin its settings section on the plugin\'s settings page', async ({ page }) => {
  // In the settings area's Modules group (navigation rework N1), with its fields above.
  await page.goto('/settings')
  await page.getByTestId('settings-nav').getByRole('link', { name: 'Slot probe' }).click()
  await expect(page).toHaveURL(/\/plugin-settings\/slot-probe$/)
  await expect(page.getByTestId('plugin-settings-form')).toBeVisible()
  const section = page.getByTestId('slot-probe-settings')
  await section.getByLabel('Greeting').fill(`Hallo ${stamp}`)
  await section.getByRole('button', { name: 'Save probe settings' }).click()
  await expect(page.getByText('Probe settings saved').first()).toBeVisible()
  const catalog = await (await page.request.get('/api/packages/catalog')).json() as { name: string, settings: { values: Record<string, unknown> } | null }[]
  expect(catalog.find(plugin => plugin.name === 'slot-probe')?.settings?.values).toEqual({ greeting: `Hallo ${stamp}` })
  // Its own route, which only admins may call (assertModuleAdmin).
  await section.getByRole('button', { name: 'Check the connection' }).click()
  await expect(page.getByText('The connection works').first()).toBeVisible()
  await page.waitForLoadState('networkidle')
  await expectAccessible(page)

  // The broken section: a notice in its place, which shows nothing of the error, and the screen around it as it was.
  const broken = page.getByTestId('plugin-part-failed-slot-probe-broken')
  await expect(broken).toContainText('Broken settings could not be shown')
  await expect(broken).not.toContainText('on purpose')
  await expect(async () => {
    expect(await moduleErrors(page)).toEqual(expect.arrayContaining([expect.objectContaining({ message: 'The slot probe settings section is broken on purpose', scope: 'settings broken', path: '/plugin-settings/slot-probe', reported: 'browser' })]))
  }).toPass()
  await expect(page.getByTestId('plugin-settings-form')).toBeVisible()
  await expect(page.getByTestId('slot-probe-settings').getByLabel('Greeting')).toHaveValue(`Hallo ${stamp}`)
})

test('builds a module page’s form from the admin host’s field components', async ({ page }) => {
  await page.goto('/plugins/slot-probe/form')
  const form = page.getByTestId('slot-probe-form')
  await form.getByRole('button', { name: 'Send' }).click()
  // The server's message, next to its field, as on SHADE's own screens.
  await expect(form.getByText('Fill in a name')).toBeVisible()
  await form.getByLabel('Name').fill('Ada')
  await form.getByRole('switch', { name: 'Loud' }).click()
  await form.getByRole('button', { name: 'Send' }).click()
  await expect(page.getByTestId('slot-probe-answer')).toHaveText('Ada likes red!')
  await expect(form.getByText('Fill in a name')).toHaveCount(0)
  await expectAccessible(page)
})

test('shows an editor only the parts their role may see, and module settings to admins only', async ({ page, browser }) => {
  const id = await newForm(page, `Werkplaats ${stamp} editor`)
  const password = `pw-${crypto.randomUUID()}`
  const email = `slots-editor-${stamp}@shade.test`
  await createTeamMember(page.request, { email, name: 'Edda Editor', role: 'editor', password })
  const editor = await signedInPage(browser, email, password, '203.0.113.81')

  // The widget for everyone, and the broken one's notice; not the admins' widget.
  await editor.goto('/')
  await expect(editor.getByTestId('slot-probe-everyone')).toBeVisible()
  await expect(editor.getByTestId('plugin-part-failed-slot-probe-broken')).toBeVisible()
  await expect(editor.getByTestId('widget-slot-probe-admins')).toHaveCount(0)
  // No panel beside the form: it needs the module's own action, which editors don't have.
  await editor.goto(`/collections/slot-probe-notes/${id}`)
  await expect(editor.getByLabel('Title', { exact: true })).toHaveValue(`Werkplaats ${stamp} editor`)
  await expect(editor.getByTestId('panel-slot-probe-facts')).toHaveCount(0)
  // The API sends editors no settings sections at all.
  const parts = await (await editor.request.get('/api/packages/packages/admin')).json() as { name: string, settings: unknown[], widgets: unknown[] }[]
  expect(parts.find(pkg => pkg.name === 'slot-probe')).toMatchObject({ settings: [], widgets: [expect.anything(), expect.anything(), expect.anything()] })
  expect((await editor.request.post('/api/packages/slot-probe/check')).status()).toBe(403)
  await editor.context().close()

  // A custom role that may read Settings and holds the module's own action: the panel shows, the module's settings
  // page never does (module configuration stays with admins, whatever the module's actions).
  const role = await page.request.post('/api/roles', { data: { key: `slot-reader-${stamp}`, name: `Slot reader ${stamp}`, grants: ['content.read', 'settings.read', 'collections.slot-probe-notes.read', 'slot-probe.read'].map(action => ({ action })) } })
  expect(role.ok()).toBe(true)
  const readerEmail = `slots-reader-${stamp}@shade.test`
  await createTeamMember(page.request, { email: readerEmail, name: 'Rik Reader', role: 'editor', password, customRole: `slot-reader-${stamp}` })
  const reader = await signedInPage(browser, readerEmail, password, '203.0.113.82')
  await reader.goto(`/collections/slot-probe-notes/${id}`)
  await expect(reader.getByTestId('panel-slot-probe-facts')).toBeVisible()
  await reader.goto('/settings')
  await expect(reader.locator('input[name="siteName"]')).toBeVisible()
  await expect(reader.getByTestId('settings-nav').getByRole('link', { name: 'Slot probe' })).toHaveCount(0)
  await reader.goto('/plugin-settings/slot-probe')
  await expect(reader.getByTestId('slot-probe-settings')).toHaveCount(0)
  expect((await reader.request.put('/api/packages/catalog/slot-probe/settings', { data: { values: { greeting: 'Not mine' } } })).status()).toBe(403)
  // Nor the section's own route: the server checks packages.manage, not the module's own action the role holds.
  expect((await reader.request.post('/api/packages/slot-probe/check')).status()).toBe(403)
  await reader.context().close()
})

test('shows nothing of the module once it is off', async ({ page }) => {
  expect((await page.request.put('/api/packages/catalog/slot-probe/enabled', { data: { enabled: false } })).ok()).toBe(true)
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  await expect(page.getByTestId('dashboard-greeting')).toBeVisible()
  await expect(page.getByTestId('dashboard-cards').locator('[data-testid^="widget-slot-probe"]')).toHaveCount(0)
  await page.goto('/plugin-settings/slot-probe')
  await expect(page.getByTestId('plugin-settings-form')).toBeVisible()
  await expect(page.getByTestId('slot-probe-settings')).toHaveCount(0)
})

test.afterAll(async ({ browser }, testInfo) => {
  // Off again for the specs after this one, also when a test above failed halfway.
  const context = await browser.newContext({ baseURL: e2eBaseUrl(testInfo.parallelIndex), storageState: e2eAuthFile(testInfo.parallelIndex) })
  await context.request.put('/api/packages/catalog/slot-probe/enabled', { data: { enabled: false } }).catch(() => null)
  await context.close()
})
