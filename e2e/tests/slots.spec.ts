import { expectAccessible } from '../a11y'
import { e2eAuthFile, e2eBaseUrl } from '../servers'
import { expect, test, type Browser, type Page } from '../test'

/*
 * Where plugins appear in the admin (decision 0056), with core's slot-probe fixture installed as a package
 * (e2e/server.ts): a widget for every editor, one for admins, one that always throws; a panel beside the posts'
 * editor for admins; a settings section (admins only, always); its own sidebar group with a page whose form is built
 * from the admin host's field components. Installed switched off, so no other spec sees it: switched on here, and off
 * again at the end.
 */

const stamp = Date.now()

async function signIn(browser: Browser, email: string, password: string, address: string): Promise<Page> {
  // From an address of its own: the sign-in rate limit counts per address.
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': address } })
  const page = await context.newPage()
  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).not.toHaveURL(/\/login/)
  return page
}

async function newPost(page: Page, title: string): Promise<string> {
  const created = await page.request.post('/api/collections/posts', { data: { data: { title, slug: `slot-${stamp}-${title.length}` } } })
  expect(created.ok()).toBe(true)
  return (await created.json() as { id: string }).id
}

// On for every test here (a failed test starts a new worker, whose afterAll switched it off), off at the end.
test.beforeEach(async ({ page }, testInfo) => {
  if (testInfo.title.startsWith('shows nothing')) return
  expect((await page.request.put('/api/plugins/catalog/slot-probe/enabled', { data: { enabled: true } })).ok()).toBe(true)
})

test('shows an admin the plugin’s cards, and a widget that throws leaves the dashboard working, its error in the log', async ({ page }) => {
  await page.goto('/')
  const widgets = page.getByTestId('dashboard-widgets')
  await expect(widgets.getByTestId('slot-probe-everyone')).toHaveText('Shown to everyone who may read the site.')
  await expect(widgets.getByTestId('slot-probe-admins')).toHaveText('Shown to admins only.')
  await expect(widgets.getByTestId('widget-slot-probe-admins')).toContainText('For admins')
  // The broken one: a notice in its place, and the dashboard around it as it was.
  await expect(page.getByTestId('plugin-part-failed-slot-probe-broken')).toContainText('Always broken could not be shown')
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  await expect(page.getByText('Recently edited', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Media library' }).click()
  await expect(page).toHaveURL(/\/media$/)
  await page.goBack()
  await expect(page.getByTestId('slot-probe-everyone')).toBeVisible()

  // The error is the plugin's, in the error log, with the part it came from.
  await expect(async () => {
    const log = await (await page.request.get('/api/errors?source=plugin:slot-probe')).json() as { items: { message: string, scope: string, plugin: string, path: string }[] }
    expect(log.items).toEqual([expect.objectContaining({ message: 'The slot probe widget is broken on purpose', scope: 'widget broken', plugin: 'slot-probe', path: '/' })])
  }).toPass()

  // Its own sidebar group, after core's.
  await expect(page.locator('#dashboard-sidebar-default').getByText('Slot probe', { exact: true }).first()).toBeVisible()
  await page.goto('/')
  await page.waitForLoadState('networkidle')
  await expectAccessible(page)
})

test('puts its panel beside the post editor: it reads the entry, and changes it only through the API', async ({ page }) => {
  const id = await newPost(page, `Voorbeeld ${stamp}`)
  await page.goto(`/collections/posts/${id}`)
  const panel = page.getByTestId('panel-slot-probe-facts')
  await expect(panel).toContainText('Probe facts')
  const title = `Voorbeeld ${stamp}`
  await expect(panel.getByTestId('slot-probe-facts')).toHaveText(`This post's title has ${title.length} characters.`)
  // The entry it gets is read-only: writing to it changes nothing.
  await panel.getByRole('button', { name: 'Change the title here' }).click()
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue(title)
  await expect(panel.getByTestId('slot-probe-facts')).toHaveText(`This post's title has ${title.length} characters.`)
  // Through the API, as the editor: the editor loads the entry again.
  await panel.getByRole('button', { name: 'Rename through the API' }).click()
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue(`${title} (renamed)`)
  await expect(panel.getByTestId('slot-probe-facts')).toHaveText(`This post's title has ${title.length + 10} characters.`)
  await page.waitForLoadState('networkidle')
  await expectAccessible(page)

  // Other collections' editors have no panel of it.
  await page.goto('/collections/navigation/singleton')
  await expect(page.getByLabel('Title', { exact: true }).or(page.getByRole('button', { name: /Save/ })).first()).toBeVisible()
  await expect(page.getByTestId('entry-panels')).toHaveCount(0)
})

test('gives an admin its settings section as a tab of Settings', async ({ page }) => {
  await page.goto('/settings')
  const tabs = page.getByTestId('settings-tabs')
  await expect(tabs.getByRole('tab', { name: 'Site' })).toHaveAttribute('aria-selected', 'true')
  // The site's own settings are where they were.
  await expect(page.locator('input[name="siteName"]')).toBeVisible()
  await tabs.getByRole('tab', { name: 'Slot probe' }).click()
  await expect(page).toHaveURL(/tab=slot-probe-general/)
  const section = page.getByTestId('slot-probe-settings')
  await section.getByLabel('Greeting').fill(`Hallo ${stamp}`)
  await section.getByRole('button', { name: 'Save probe settings' }).click()
  await expect(page.getByText('Probe settings saved').first()).toBeVisible()
  const catalog = await (await page.request.get('/api/plugins/catalog')).json() as { name: string, settings: { values: Record<string, unknown> } | null }[]
  expect(catalog.find(plugin => plugin.name === 'slot-probe')?.settings?.values).toEqual({ greeting: `Hallo ${stamp}` })
  await page.waitForLoadState('networkidle')
  await expectAccessible(page)
})

test('builds a plugin page’s form from the admin host’s field components', async ({ page }) => {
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

test('shows an editor only the parts their role may see, and plugin settings to admins only', async ({ page, browser }) => {
  const id = await newPost(page, `Werkplaats ${stamp} editor`)
  const password = `pw-${crypto.randomUUID()}`
  const email = `slots-editor-${stamp}@shade.test`
  expect((await page.request.post('/api/users', { data: { email, name: 'Edda Editor', role: 'editor', password } })).ok()).toBe(true)
  const editor = await signIn(browser, email, password, '203.0.113.81')

  // The widget for everyone, and the broken one's notice; not the admins' widget.
  await editor.goto('/')
  await expect(editor.getByTestId('slot-probe-everyone')).toBeVisible()
  await expect(editor.getByTestId('plugin-part-failed-slot-probe-broken')).toBeVisible()
  await expect(editor.getByTestId('widget-slot-probe-admins')).toHaveCount(0)
  // No panel beside the post: it needs the plugin's own action, which editors don't have.
  await editor.goto(`/collections/posts/${id}`)
  await expect(editor.getByLabel('Title', { exact: true })).toHaveValue(`Werkplaats ${stamp} editor`)
  await expect(editor.getByTestId('panel-slot-probe-facts')).toHaveCount(0)
  // The API sends editors no settings sections at all.
  const parts = await (await editor.request.get('/api/plugins/packages/admin')).json() as { name: string, settings: unknown[], widgets: unknown[] }[]
  expect(parts.find(pkg => pkg.name === 'slot-probe')).toMatchObject({ settings: [], widgets: [expect.anything(), expect.anything(), expect.anything()] })
  await editor.context().close()

  // A custom role that may read Settings and holds the plugin's own action: the panel shows, the plugin's settings
  // tab never does (plugin configuration stays with admins, whatever the plugin's actions).
  const role = await page.request.post('/api/roles', { data: { key: `slot-reader-${stamp}`, name: `Slot reader ${stamp}`, actions: ['site.read', 'settings.read', 'collections.posts.read', 'slot-probe.read'] } })
  expect(role.ok()).toBe(true)
  const readerEmail = `slots-reader-${stamp}@shade.test`
  expect((await page.request.post('/api/users', { data: { email: readerEmail, name: 'Rik Reader', role: 'editor', password, customRole: `slot-reader-${stamp}` } })).ok()).toBe(true)
  const reader = await signIn(browser, readerEmail, password, '203.0.113.82')
  await reader.goto(`/collections/posts/${id}`)
  await expect(reader.getByTestId('panel-slot-probe-facts')).toBeVisible()
  await reader.goto('/settings')
  await expect(reader.locator('input[name="siteName"]')).toBeVisible()
  await expect(reader.getByTestId('settings-tabs')).toHaveCount(0)
  await reader.goto('/settings?tab=slot-probe-general')
  await expect(reader.getByTestId('slot-probe-settings')).toHaveCount(0)
  expect((await reader.request.put('/api/plugins/catalog/slot-probe/settings', { data: { values: { greeting: 'Not mine' } } })).status()).toBe(403)
  await reader.context().close()
})

test('shows nothing of the plugin once it is off', async ({ page }) => {
  expect((await page.request.put('/api/plugins/catalog/slot-probe/enabled', { data: { enabled: false } })).ok()).toBe(true)
  await page.goto('/')
  await expect(page.getByText('Recently edited', { exact: true })).toBeVisible()
  await expect(page.getByTestId('dashboard-widgets')).toHaveCount(0)
  await page.goto('/settings')
  await expect(page.locator('input[name="siteName"]')).toBeVisible()
  await expect(page.getByTestId('settings-tabs')).toHaveCount(0)
})

test.afterAll(async ({ browser }, testInfo) => {
  // Off again for the specs after this one, also when a test above failed halfway.
  const context = await browser.newContext({ baseURL: e2eBaseUrl(testInfo.parallelIndex), storageState: e2eAuthFile(testInfo.parallelIndex) })
  await context.request.put('/api/plugins/catalog/slot-probe/enabled', { data: { enabled: false } }).catch(() => null)
  await context.close()
})
