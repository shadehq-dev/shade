import { expectAccessible } from '../a11y.ts'
import { createTeamMember, openSection, signIn } from '../helpers.ts'
import { expect, test, type Locator, type Page } from '../test.ts'

// Two places: work in the main sidebar, in sections, and the settings area with a menu of its own, reached by one
// Settings link in the pinned foot and left by "Back to work". Every screen stays reachable on a laptop screen.
test('the sidebar holds daily work in sections, and the settings area its own menu', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  const sidebar = page.locator('#dashboard-sidebar-default')
  // Work: Home, the sections that hold something (the customers among them), the modules' pages; no admin screens, no
  // "Extensions", and no section with nothing in it.
  const work = page.getByTestId('work-nav')
  await expect(work.getByRole('link', { name: 'Home' })).toBeVisible()
  // Content and Customers are one row each, opening their views with their links.
  await expect(work.getByRole('button', { name: 'Content', exact: true })).toBeVisible()
  await expect(work.getByRole('button', { name: 'Customers', exact: true })).toBeVisible()
  await expect(work.getByRole('link', { name: 'AI changes' })).toHaveCount(0)
  await expect(work.getByRole('link', { name: 'Contacts' })).toHaveCount(0)
  await expect((await openSection(page, 'Customers')).getByRole('link', { name: 'Organisations' })).toBeVisible()
  await page.getByTestId('view-back').click()
  await expect(work.getByText('Bookings', { exact: true })).toHaveCount(0)
  await expect(sidebar.getByRole('link', { name: 'Audit log' })).toHaveCount(0)
  await expect(sidebar.getByText('Extensions')).toHaveCount(0)
  // The foot (the Trash, Settings and the account) stays on the screen, out of the sections.
  const foot = page.getByTestId('sidebar-foot')
  await expect(foot.getByRole('link', { name: 'Trash' })).toBeInViewport()
  await expect(work.getByRole('link', { name: 'Trash' })).toHaveCount(0)
  await expect(sidebar.locator('[data-slot="footer"]')).toBeInViewport()

  // Settings opens the settings area at its home: every settings screen as a card in the menu's groups, and back.
  await foot.getByRole('link', { name: 'Settings' }).click()
  await expect(page).toHaveURL(/\/settings-home$/)
  const menu = page.getByTestId('settings-nav')
  const groups = ['Your business', 'Team and access', 'Connections', 'Modules', 'Records and safety']
  for (const group of groups) await expect(menu.getByText(group, { exact: true }).first()).toBeVisible()
  const home = page.getByTestId('settings-home')
  await expect(home.getByRole('heading', { level: 2 })).toHaveText(groups)
  // Email is the business's own setting now, next to General's sections, such as Languages.
  await expect(home.getByRole('region', { name: 'Your business' }).getByRole('link', { name: 'Email' })).toBeVisible()
  await expect(home.getByRole('region', { name: 'Your business' }).getByRole('link', { name: 'Languages' })).toBeVisible()
  // The filter keeps the cards whose name (or group's name) holds its words, and says so when none does.
  const filter = home.getByRole('searchbox', { name: 'Filter settings' })
  await filter.fill('audit')
  await expect(home.getByRole('link')).toHaveText(['Audit log'])
  await filter.fill('connections')
  await expect(home.getByRole('heading', { level: 2 })).toHaveText(['Connections'])
  await filter.fill('nothing like this')
  await expect(home.getByRole('status')).toHaveText('No settings match.')
  await filter.fill('')
  await expect(home.getByRole('status')).toHaveText('')
  await expect(menu.getByRole('link', { name: 'Contacts' })).toHaveCount(0)
  // The same foot here: the Trash and Settings stay where they were.
  await expect(foot.getByRole('link', { name: 'Trash' })).toBeVisible()
  await menu.getByRole('link', { name: 'Audit log' }).click()
  await expect(page).toHaveURL(/\/audit$/)
  await expect(page.getByTestId('settings-nav')).toBeVisible()
  await page.getByTestId('settings-nav').getByRole('link', { name: 'Back to work' }).click()
  await expect(page.getByTestId('work-nav')).toBeVisible()

  // Opened directly, a settings screen shows the settings menu.
  await page.goto('/team')
  await expect(page.getByTestId('settings-nav').getByRole('link', { name: 'Team', exact: true })).toBeVisible()
})

test('search finds every screen and each card of the site\'s settings, and opens it there (navigation rework N2)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  await page.locator('#dashboard-sidebar-default').getByRole('button', { name: /Search/ }).click()
  const search = page.getByRole('dialog')
  await search.locator('input').first().fill('Data retention')
  await search.getByRole('option', { name: 'Data retention' }).click()
  await expect(page).toHaveURL(/\/settings#retention$/)
  await expect(page.locator('#retention')).toBeInViewport()
})

test('search finds entries as typed, screens by their keywords, and offers what may be created', async ({ page }) => {
  // Something to find: a draft post (the entry-probe fixture's), indexed for the admin as it is saved.
  const title = `Zoekbaar ${Date.now()}`
  const created = await page.request.post('/api/collections/entry-probe-posts', { data: { data: { title, slug: title.toLowerCase().replace(' ', '-') } } })
  expect(created.ok()).toBe(true)
  const { id } = await created.json() as { id: string }

  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  const open = async () => {
    await page.locator('#dashboard-sidebar-default').getByRole('button', { name: /Search/ }).click()
    return page.getByRole('dialog')
  }
  let search = await open()
  const input = search.locator('input').first()
  // The index is written beside the save: typed again until it is there.
  await expect(async () => {
    await input.fill('')
    await input.fill(title)
    await expect(search.getByRole('option', { name: title })).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 20_000 })
  await search.getByRole('option', { name: title }).click()
  await expect(page).toHaveURL(new RegExp(`/collections/entry-probe-posts/${id}$`))

  // A word that is no screen's name: "customer" finds Contacts.
  search = await open()
  await search.locator('input').first().fill('customer')
  await search.getByRole('option', { name: 'Contacts' }).click()
  await expect(page).toHaveURL(/\/contacts$/)

  // Create opens the screen that does it, here the team's form.
  search = await open()
  await search.locator('input').first().fill('Add a team member')
  await search.getByRole('option', { name: 'Add a team member' }).click()
  await expect(page).toHaveURL(/\/team$/)
  await expect(page.getByRole('dialog').getByText('New team member').first()).toBeVisible()
})

test('? lists the keyboard shortcuts, from the account menu too, but not while typing in a field', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/audit')
  await expect(page.getByRole('heading', { name: 'Audit log' }).first()).toBeVisible()
  await page.locator('body').press('?')
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByTestId('keyboard-shortcuts')).toContainText('Go to Media')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  await page.getByRole('textbox', { name: 'Search the summaries' }).press('?')
  await expect(dialog).toBeHidden()

  await page.locator('#dashboard-sidebar-default [data-slot="footer"]').getByRole('button').last().click()
  await page.getByRole('menuitem', { name: 'Keyboard shortcuts' }).click()
  await expect(dialog).toBeVisible()
})

test('on a phone the menu opens from the left with the place it is in, and the account at its foot (navigation rework N2)', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Open sidebar' }).first().click()
  // The menu is named for what it is, not after the button that opened it.
  const menu = page.getByRole('dialog', { name: 'Menu' })
  await expect((await openSection(menu, 'Content')).getByRole('link', { name: 'AI changes' })).toBeVisible()
  const box = (await menu.boundingBox())!
  expect(box.x).toBeLessThanOrEqual(1)
  expect(box.height).toBeGreaterThan(700)
  // The site, which the top bar has no room for on a phone, in a new tab that the link names.
  const site = menu.getByRole('link', { name: 'View site (opens in a new tab)' })
  await expect(site).toHaveAttribute('target', '_blank')
  await expect(site).toHaveAttribute('rel', 'noopener noreferrer')
  await expect(page.getByTestId('top-bar-view-site')).toBeHidden()
  await menu.getByTestId('sidebar-foot').getByRole('link', { name: 'Settings' }).click()
  await expect(page).toHaveURL(/\/settings-home$/)
  await page.getByRole('button', { name: 'Open sidebar' }).first().click()
  await expect(page.getByRole('dialog').getByTestId('settings-nav').getByRole('link', { name: 'Back to work' })).toBeVisible()
})

/** Each of these is at least 44 by 44 pixels, an easy target on a phone. */
async function expectTappable(targets: { boundingBox: () => Promise<{ width: number, height: number } | null>, textContent: () => Promise<string | null> }[]) {
  expect(targets.length).toBeGreaterThan(0)
  for (const target of targets) {
    const box = (await target.boundingBox())!
    expect(box.width, await target.textContent() ?? '').toBeGreaterThanOrEqual(44)
    expect(box.height, await target.textContent() ?? '').toBeGreaterThanOrEqual(44)
  }
}

test('on a phone the bottom bar leads home, to the Inbox and Content, opens search and the menu, each tab big enough to tap', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  const bar = page.getByRole('navigation', { name: 'Main' })
  await expect(bar.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
  await expectTappable([...await bar.getByRole('link').all(), ...await bar.getByRole('button').all(), ...await page.getByTestId('top-bar').getByRole('button').all()])
  // The bar covers nothing: the screen ends above it.
  const body = (await page.locator('main [data-slot="body"]').first().boundingBox())!
  expect(body.y + body.height).toBeLessThanOrEqual((await bar.boundingBox())!.y + 1)

  await bar.getByRole('link', { name: /^Inbox/ }).click()
  await expect(page).toHaveURL(/\/inbox$/)
  await expect(bar.getByRole('link', { name: /^Inbox/ })).toHaveAttribute('aria-current', 'page')

  // Content: a sheet that Escape closes, giving focus back to its tab; choosing a screen closes it, the one already open too.
  const content = bar.getByRole('button', { name: 'Content' })
  const sheet = page.getByRole('dialog', { name: 'Content' })
  await content.click()
  await expect(sheet.getByRole('link', { name: 'Media' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect(content).toBeFocused()
  await content.click()
  await sheet.getByRole('link', { name: 'Media' }).click()
  await expect(page).toHaveURL(/\/media$/)
  await expect(sheet).toBeHidden()
  await expect(content).toHaveAttribute('aria-current', 'page')
  await content.click()
  await sheet.getByRole('link', { name: 'Media' }).click()
  await expect(sheet).toBeHidden()

  await bar.getByRole('button', { name: 'Search' }).click()
  await expect(page.getByRole('dialog').locator('input').first()).toBeFocused()
  await page.keyboard.press('Escape')

  // The menu's rows and the account menu's items are big enough to tap too.
  await bar.getByRole('button', { name: 'Menu' }).click()
  const menu = page.getByRole('dialog', { name: 'Menu' })
  await expect(menu.getByTestId('work-nav')).toBeVisible()
  await expectTappable([
    ...await menu.getByTestId('work-nav').getByRole('link').all(),
    ...await menu.getByTestId('work-nav').getByRole('button').all(),
    ...await menu.getByTestId('sidebar-foot').getByRole('link').all(),
    menu.getByTestId('sidebar-view-site'),
    menu.getByRole('button', { name: 'Test Admin' })
  ])
  await menu.getByRole('button', { name: 'Test Admin' }).click()
  await expect(page.getByRole('menuitem').first()).toBeVisible()
  // Measured once the menu has finished growing into place.
  await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== 'running'))
  await expectTappable(await page.getByRole('menuitem').all())
})

test('on a phone the top bar’s back link is big enough to tap', async ({ page }) => {
  const stamp = Date.now()
  const post = await (await page.request.post('/api/collections/entry-probe-posts', { data: { data: { title: `Tap ${stamp}`, slug: `tap-${stamp}` } } })).json() as { id: string }
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(`/collections/entry-probe-posts/${post.id}`)
  await expect(page.getByTestId('top-bar-back')).toBeVisible()
  await expectTappable([...await page.getByTestId('top-bar').getByRole('link').all(), ...await page.getByTestId('top-bar').getByRole('button').all()])
})

test('the bottom bar is for phones only', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  await expect(page.getByTestId('bottom-bar')).toBeHidden()
})

// Content, Customers and a group (a collection's entries, a module's pages) are each one row with a chevron; choosing it
// replaces the list with its own view: Back with its name, then its links, and a group inside Content opens a view of
// its own in turn. The search and the foot stay where they are.
test('Content and Customers open as views with the mouse and Back returns to the list', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  const work = page.getByTestId('work-nav')
  for (const [name, link] of [['Content', 'AI changes'], ['Customers', 'Contacts']] as const) {
    const section = work.getByRole('button', { name, exact: true })
    await expect(section).not.toHaveAttribute('aria-expanded')
    await expect(work.getByRole('link', { name: link, exact: true })).toHaveCount(0)
    await section.click()
    const view = page.getByRole('navigation', { name, exact: true })
    await expect(view.getByRole('link', { name: link, exact: true })).toBeVisible()
    // The rest of the list is gone from the sidebar; the search and the foot stay.
    await expect(work.getByRole('link', { name: 'Home' })).toHaveCount(0)
    await expect(page.locator('#dashboard-sidebar-default').getByRole('button', { name: /Search/ })).toBeVisible()
    await expect(page.getByTestId('sidebar-foot').getByRole('link', { name: 'Settings' })).toBeVisible()
    await page.getByTestId('view-back').click()
    await expect(view).toHaveCount(0)
    await expect(work.getByRole('link', { name: 'Home' })).toBeVisible()
    await expect(section).toBeFocused()
  }
  // Content holds a collection group as a row with a chevron, not as a heading over links.
  await work.getByRole('button', { name: 'Content', exact: true }).click()
  await expect(page.getByRole('navigation', { name: 'Content', exact: true }).getByRole('button', { name: 'Entry probe' })).toBeVisible()
})

test('Content opens its view with the keyboard, focus moves to Back, and Escape or Back returns it to the section\'s row', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  const section = page.getByTestId('work-nav').getByRole('button', { name: 'Content', exact: true })
  await section.focus()
  await page.keyboard.press('Enter')
  const back = page.getByTestId('view-back')
  await expect(back).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('navigation', { name: 'Content', exact: true })).toHaveCount(0)
  await expect(section).toBeFocused()
  await page.keyboard.press('Space')
  await expect(back).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(section).toBeFocused()
})

test('a group inside Content opens its own view, and Back or Escape steps up one level at a time', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  const work = page.getByTestId('work-nav')
  await work.getByRole('button', { name: 'Content', exact: true }).click()
  const group = work.getByRole('button', { name: 'Entry probe' })
  await expect(work.getByRole('link', { name: 'Posts', exact: true })).toHaveCount(0)
  await group.click()
  const view = page.getByRole('navigation', { name: 'Entry probe' })
  await expect(view.getByRole('link', { name: 'Posts', exact: true })).toBeVisible()
  await expect(page.getByTestId('view-back')).toBeFocused()
  // Back: Content's view, focus on the row that opened this level.
  await page.getByTestId('view-back').click()
  await expect(view).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: 'Content', exact: true })).toBeVisible()
  await expect(group).toBeFocused()
  // Back again: the top level, focus on Content's row.
  await page.getByTestId('view-back').click()
  await expect(page.getByRole('navigation', { name: 'Content', exact: true })).toHaveCount(0)
  await expect(work.getByRole('button', { name: 'Content', exact: true })).toBeFocused()
  // Escape steps back one level each time too.
  await work.getByRole('button', { name: 'Content', exact: true }).click()
  await group.click()
  await page.keyboard.press('Escape')
  await expect(group).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(work.getByRole('button', { name: 'Content', exact: true })).toBeFocused()
  await expect(page.getByRole('navigation', { name: 'Content', exact: true })).toHaveCount(0)
})

test('a screen inside a group of Content opens the sidebar in Content › Entry probe, and each row on the way carries the current pill', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/collections/entry-probe-posts')
  const view = page.getByRole('navigation', { name: 'Entry probe' })
  await expect(view.getByRole('link', { name: 'Posts', exact: true })).toHaveAttribute('aria-current', 'page')
  await page.getByTestId('view-back').click()
  const group = page.getByTestId('work-nav').getByRole('button', { name: 'Entry probe' })
  await expect(group).toHaveAttribute('aria-current', 'true')
  await page.getByTestId('view-back').click()
  const section = page.getByTestId('work-nav').getByRole('button', { name: 'Content', exact: true })
  await expect(section).toHaveAttribute('aria-current', 'true')
  // Following another link of the group moves the view with the screen.
  await section.click()
  await group.click()
  await view.getByRole('link', { name: 'Cards', exact: true }).click()
  await expect(page).toHaveURL(/\/collections\/entry-probe-cards/)
  await expect(view.getByRole('link', { name: 'Cards', exact: true })).toHaveAttribute('aria-current', 'page')
  // A screen in Content outside the group shows Content's view.
  await page.getByTestId('view-back').click()
  await page.getByRole('navigation', { name: 'Content', exact: true }).getByRole('link', { name: 'AI changes' }).click()
  await expect(page).toHaveURL(/\/ai-changes/)
  await expect(page.getByRole('navigation', { name: 'Content', exact: true }).getByRole('link', { name: 'AI changes' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('navigation', { name: 'Entry probe' })).toHaveCount(0)
  // A screen outside both shows the list.
  await page.getByTestId('view-back').click()
  await page.getByTestId('work-nav').getByRole('link', { name: 'Home' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByTestId('work-nav').getByRole('link', { name: 'Home' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Content', exact: true })).toHaveCount(0)
})

test('a contacts screen opens the sidebar in Customers', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/contacts')
  const view = page.getByRole('navigation', { name: 'Customers', exact: true })
  await expect(view.getByRole('link', { name: 'Contacts', exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(view.getByRole('link', { name: 'Organisations', exact: true })).toBeVisible()
  await page.getByTestId('view-back').click()
  await expect(page.getByTestId('work-nav').getByRole('button', { name: 'Customers', exact: true })).toHaveAttribute('aria-current', 'true')
})

test('search still lists every page, whichever view the sidebar is in', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  await page.locator('#dashboard-sidebar-default').getByRole('button', { name: /Search/ }).click()
  const search = page.getByRole('dialog')
  // An empty query lists only the first of each group, so each name is typed.
  for (const name of ['AI changes', 'Contacts', 'Organisations', 'Media']) {
    await search.locator('input').first().fill(name)
    await expect(search.getByRole('option', { name, exact: true })).toBeVisible()
  }
})

test('the views of Content and of a group in it have no accessibility violations', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  await page.getByTestId('work-nav').getByRole('button', { name: 'Content', exact: true }).click()
  await expect(page.getByTestId('view-back')).toBeFocused()
  await expectAccessible(page)
  await page.getByTestId('work-nav').getByRole('button', { name: 'Entry probe' }).click()
  await expect(page.getByTestId('view-back')).toBeFocused()
  await expectAccessible(page)
})

test('on a phone the menu has the same views, nested', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  await page.getByTestId('bottom-bar-menu').click()
  const menu = page.getByRole('dialog', { name: 'Menu' })
  await menu.getByTestId('work-nav').getByRole('button', { name: 'Content', exact: true }).click()
  const content = menu.getByRole('navigation', { name: 'Content', exact: true })
  await expect(content.getByRole('link', { name: 'AI changes' })).toBeVisible()
  await menu.getByTestId('work-nav').getByRole('button', { name: 'Entry probe' }).click()
  const view = menu.getByRole('navigation', { name: 'Entry probe' })
  await expect(view.getByRole('link', { name: 'Posts', exact: true })).toBeVisible()
  await expectTappable([...await view.getByRole('link').all(), ...await view.getByRole('button').all()])
  await menu.getByTestId('view-back').click()
  await expectTappable([...await content.getByRole('link').all(), ...await content.getByRole('button').all()])
  await menu.getByTestId('view-back').click()
  await expect(menu.getByTestId('work-nav').getByRole('link', { name: 'Home' })).toBeVisible()
  await menu.getByTestId('work-nav').getByRole('button', { name: 'Content', exact: true }).click()
  await menu.getByTestId('work-nav').getByRole('button', { name: 'Entry probe' }).click()
  await view.getByRole('link', { name: 'Posts', exact: true }).click()
  await expect(page).toHaveURL(/\/collections\/entry-probe-posts/)
  await expect(menu).toBeHidden()
})

/** Adds a made-up package to what the admin reads, with one work page that names no section: it goes in the More row. */
async function withSectionlessPackage(page: Page) {
  await page.route('**/api/packages/packages/admin', async (route) => {
    const response = await route.fetch()
    const list = await response.json() as unknown[]
    const stub = {
      name: 'more-probe', version: '0.0.1', pages: [], permissions: null, collections: [], messages: {}, labels: {}, errors: {}, style: null,
      sidebar: [{ label: 'More probe page', icon: 'i-lucide-flask-conical', to: '/plugins/more-probe/page', requires: 'content.read' }],
      sidebarGroup: null, widgets: [], panels: [], contactPanels: [], organisationPanels: [], settings: [], listActions: [], entryActions: [], entryChips: [], entryColumns: [], inbox: [], search: []
    }
    await route.fulfill({ response, json: [...list, stub] })
  })
}

// Modules' pages that name no section share one More row: a view with a heading per module over its links.
test('the pages of modules without a section share a More row, opened and left with the keyboard', async ({ page }) => {
  await withSectionlessPackage(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  const work = page.getByTestId('work-nav')
  const row = work.getByRole('button', { name: 'More', exact: true })
  await expect(row).toBeVisible()
  await expect(work.getByRole('link', { name: 'More probe page' })).toHaveCount(0)
  await row.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('view-back')).toBeFocused()
  const view = page.getByRole('navigation', { name: 'More', exact: true })
  await expect(view.getByText('More probe', { exact: true })).toBeVisible()
  await expect(view.getByRole('link', { name: 'More probe page' })).toBeVisible()
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('navigation', { name: 'More', exact: true })).toHaveCount(0)
  await expect(row).toBeFocused()
  await expect(page.locator('[data-group="section:more"]')).toBeFocused()
  await page.keyboard.press('Space')
  await expect(page.getByTestId('view-back')).toBeFocused()
  await page.getByTestId('view-back').click()
  await expect(row).toBeFocused()
  // Search finds the page too.
  await page.keyboard.press('Control+k')
  await page.getByRole('dialog').locator('input').first().fill('More probe')
  await expect(page.getByRole('dialog').getByRole('option', { name: /More probe page/ })).toBeVisible()
})

test('on a phone the More row opens its view in the menu', async ({ page }) => {
  await withSectionlessPackage(page)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  await page.getByTestId('bottom-bar-menu').click()
  const menu = page.getByRole('dialog', { name: 'Menu' })
  const row = menu.getByTestId('work-nav').getByRole('button', { name: 'More', exact: true })
  await row.focus()
  await page.keyboard.press('Enter')
  await expect(menu.getByTestId('view-back')).toBeFocused()
  const view = menu.getByRole('navigation', { name: 'More', exact: true })
  await expect(view.getByText('More probe', { exact: true })).toBeVisible()
  await expect(view.getByRole('link', { name: 'More probe page' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeVisible()
  await expect(menu.locator('[data-group="section:more"]')).toBeFocused()
})

test('in the rail the More row is one icon whose popover has the heading over the link', async ({ page }) => {
  await withSectionlessPackage(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  await page.getByTestId('sidebar-collapse').click()
  const icon = page.getByTestId('work-nav').getByRole('button', { name: 'More', exact: true })
  await icon.focus()
  await page.keyboard.press('Enter')
  const popover = page.locator('[data-reka-popper-content-wrapper]')
  await expect(popover.getByText('More probe', { exact: true })).toBeVisible()
  await expect(popover.getByRole('link', { name: 'More probe page' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(popover).toBeHidden()
  await expect(page.locator('[data-group="section:more"]')).toBeFocused()
})

test('on a phone Escape in a view steps back one level and keeps the menu open', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  await page.getByTestId('bottom-bar-menu').click()
  const menu = page.getByRole('dialog', { name: 'Menu' })
  const section = menu.getByTestId('work-nav').getByRole('button', { name: 'Content', exact: true })
  await section.click()
  const group = menu.getByTestId('work-nav').getByRole('button', { name: 'Entry probe' })
  await group.click()
  await expect(menu.getByTestId('view-back')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu.getByRole('navigation', { name: 'Entry probe' })).toHaveCount(0)
  await expect(menu).toBeVisible()
  await expect(group).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toBeVisible()
  await expect(section).toBeFocused()
})

test('the appearance follows the system until someone picks one, and can go back to it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/')
  const html = page.locator('html')
  await expect(html).toHaveClass(/dark/)
  const appearance = async () => {
    await page.locator('#dashboard-sidebar-default [data-slot="footer"]').getByRole('button', { name: 'Test Admin' }).click()
    await page.getByRole('menuitem', { name: 'Appearance', exact: true }).click()
  }
  await appearance()
  await expect(page.getByRole('menuitemcheckbox', { name: 'System' })).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('menuitemcheckbox', { name: 'Light' }).click()
  await expect(html).not.toHaveClass(/dark/)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await appearance()
  await expect(page.getByRole('menuitemcheckbox', { name: 'Light' })).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('menuitemcheckbox', { name: 'System' }).click()
  await expect(html).toHaveClass(/dark/)
})

test('the settings home tells a team member with no settings to open so, without a filter', async ({ page, browser }) => {
  const stamp = Date.now()
  const email = `ed-settings-${stamp}@voorbeeld.test`
  const password = `settings-home-password-${stamp}`
  await createTeamMember(page.request, { email, name: 'Ed Settings', role: 'editor', password })
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const ed = await context.newPage()
  await signIn(ed, email, password)
  await expect(ed.getByTestId('sidebar-foot').getByRole('link', { name: 'Settings' })).toHaveCount(0)
  await ed.goto('/settings-home')
  const home = ed.getByTestId('settings-home')
  await expect(home.getByRole('status')).toHaveText('You have no settings to open.')
  await expect(home.getByRole('searchbox')).toHaveCount(0)
  await context.close()
})

test('every screen\'s top bar says where it is, what waits and links to the site', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/audit')
  await expect(page.getByRole('heading', { level: 1, name: 'Audit log' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Where you are' })).toHaveText(/Records and safety/)

  // What waits, in a dialog named by its heading, with the way to the Inbox (the forms module's tests check its list);
  // Escape gives the focus back to the bell.
  const bell = page.getByTestId('top-bar-waiting')
  await expect(bell).toHaveAccessibleName(/^What waits/)
  await bell.click()
  const waiting = page.getByRole('dialog', { name: 'What waits' })
  await expect(waiting.getByRole('link', { name: 'Open the Inbox' })).toHaveAttribute('href', '/inbox')
  await page.keyboard.press('Escape')
  await expect(waiting).toBeHidden()
  await expect(bell).toBeFocused()

  // The site's address from the general settings, in a new tab that the link names, telling the site nothing.
  const { siteUrl } = await (await page.request.get('/api/settings/public')).json() as { siteUrl: string }
  const site = page.getByRole('link', { name: 'View site (opens in a new tab)' })
  await expect(site).toHaveAttribute('href', siteUrl)
  await expect(site).toHaveAttribute('target', '_blank')
  await expect(site).toHaveAttribute('rel', 'noopener noreferrer')
})

test('an item\'s top bar links back to its list, as one back link on a phone', async ({ page }) => {
  const stamp = Date.now()
  const post = await (await page.request.post('/api/collections/entry-probe-posts', { data: { data: { title: `Top bar ${stamp}`, slug: `top-bar-${stamp}` } } })).json() as { id: string }
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(`/collections/entry-probe-posts/${post.id}`)
  const crumbs = page.getByRole('navigation', { name: 'Where you are' })
  await crumbs.getByRole('link').click()
  await expect(page).toHaveURL(/\/collections\/entry-probe-posts$/)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/collections/entry-probe-posts/${post.id}`)
  await expect(crumbs).toBeHidden()
  await page.getByTestId('top-bar-back').click()
  await expect(page).toHaveURL(/\/collections\/entry-probe-posts$/)
})

// The sidebar collapses to a rail of icons with its own button in the foot; the choice is kept per browser, and a
// row's name shows as a tooltip on hover and on keyboard focus.
test('the sidebar collapses to a rail, remembers it and names the rows in tooltips', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  const sidebar = page.locator('#dashboard-sidebar-default')
  const work = page.getByTestId('work-nav')
  await expect(work.getByText('Home', { exact: true })).toBeVisible()

  await page.getByTestId('sidebar-collapse').click()
  await expect(page.getByTestId('sidebar-collapse')).toHaveAccessibleName('Expand sidebar')
  await expect(work.getByRole('link', { name: 'Home' })).toBeVisible()
  expect((await work.getByRole('link', { name: 'Home' }).boundingBox())?.width).toBeLessThan(60)
  expect((await sidebar.boundingBox())?.width).toBeLessThan(90)

  await work.getByRole('link', { name: 'Home' }).focus()
  await expect(page.getByRole('tooltip', { name: 'Home' })).toBeVisible()

  await page.reload()
  await expect(page.getByTestId('sidebar-collapse')).toHaveAccessibleName('Expand sidebar')
  await page.getByTestId('sidebar-collapse').click()
  await expect(page.getByTestId('sidebar-collapse')).toHaveAccessibleName('Collapse sidebar')
  await expect(work.getByText('Home', { exact: true })).toBeVisible()
})

test('a width dragged on the sidebar survives a reload', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  const sidebar = page.locator('#dashboard-sidebar-default')
  const before = (await sidebar.boundingBox())!.width
  const handle = page.locator('#dashboard-sidebar-default + [data-slot="handle"]')
  const grip = (await handle.boundingBox())!
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 200)
  await page.mouse.down()
  await page.mouse.move(grip.x + grip.width / 2 + 48, grip.y + 200, { steps: 6 })
  await page.mouse.up()
  const dragged = (await sidebar.boundingBox())!.width
  expect(dragged).toBeGreaterThan(before + 30)

  await page.reload()
  await expect(sidebar).toBeVisible()
  expect(Math.abs((await sidebar.boundingBox())!.width - dragged)).toBeLessThan(2)
})

test('in the rail the tooltip shows on hover too, and the search and account buttons have one', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  await page.getByTestId('sidebar-collapse').click()
  const sidebar = page.locator('#dashboard-sidebar-default')
  const shows = async (target: Locator, name: string | RegExp) => {
    await target.hover()
    await expect(page.getByRole('tooltip', { name })).toBeVisible()
    await page.mouse.move(700, 400)
    await expect(page.getByRole('tooltip')).toHaveCount(0)
  }
  await shows(page.getByTestId('work-nav').getByRole('link', { name: 'Home' }), 'Home')
  await shows(sidebar.getByRole('button', { name: /Search/ }), /Search/)
  await shows(sidebar.locator('[data-slot="footer"]').getByRole('button', { name: 'Test Admin' }), 'Test Admin')
})

// A group (a collection's entries, a module's pages) is one icon in the rail; its links open from it with the keyboard.
test('in the rail a keyboard user opens a group and follows one of its links', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  await page.getByTestId('sidebar-collapse').click()
  const focused = () => page.evaluate(() => document.activeElement?.textContent?.trim() ?? '')
  await page.getByTestId('work-nav').getByRole('link', { name: 'Home' }).focus()
  let reached = false
  for (let step = 0; step < 20 && !reached; step++) {
    await page.keyboard.press('Tab')
    reached = (await focused()) === 'Content'
  }
  expect(reached).toBe(true)
  await page.keyboard.press('Enter')
  const posts = page.getByRole('link', { name: 'Posts', exact: true })
  await expect(posts).toBeVisible()
  // A group inside the section is a sub-heading over its own links in the same popover.
  await expect(page.locator('[data-reka-popper-content-wrapper]').getByText('Entry probe', { exact: true })).toBeVisible()
  await expect(page.locator('[data-reka-popper-content-wrapper]').getByRole('link', { name: 'AI changes' })).toBeVisible()
  for (let step = 0; step < 10 && (await focused()) !== 'Posts'; step++) await page.keyboard.press('Tab')
  await expect(posts).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/collections\/entry-probe-posts/)
  // The popover closes once a link is followed, and the group's icon shows the current screen.
  await expect(posts).toBeHidden()
  const group = page.getByTestId('work-nav').getByRole('button', { name: 'Content', exact: true })
  await expect(group).toHaveAttribute('aria-current', 'true')
  await expect(group).toBeFocused()

  // A link in the rail itself keeps the focus, and the group no longer shows as current elsewhere.
  const home = page.getByTestId('work-nav').getByRole('link', { name: 'Home' })
  await home.focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/$/)
  await expect(home).toBeFocused()
  await expect(group).not.toHaveAttribute('aria-current')

  // With the mouse too.
  await page.getByTestId('work-nav').getByRole('button', { name: 'Content', exact: true }).click()
  await page.getByRole('link', { name: 'Cards', exact: true }).click()
  await expect(page).toHaveURL(/\/collections\/entry-probe-cards/)
  await expect(page.getByRole('link', { name: 'Cards', exact: true })).toBeHidden()
})

// In the rail a group's popover opens beside its icon with its top level with the icon's top; when it would run past the
// bottom of the sidebar it opens upwards instead, its bottom level with the icon's bottom, if its top then stays on the
// screen, and otherwise it is shifted into view and scrolls. Content's icon is near the top, so only the last holds for it.
test('in the rail a section\'s popover is level with its icon\'s top, and stays on the screen when the screen is too short for it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/')
  await page.getByTestId('sidebar-collapse').click()
  const icon = page.getByTestId('work-nav').getByRole('button', { name: 'Content', exact: true })
  await icon.click()
  const popover = page.locator('[data-reka-popper-content-wrapper]:has([data-slot="childList"])')
  const box = async (target: Locator) => (await target.boundingBox())!
  await expect(popover).toBeVisible()
  await expect.poll(async () => Math.abs((await box(popover)).y - (await box(icon)).y)).toBeLessThanOrEqual(4)
  expect((await box(popover)).x).toBeGreaterThan((await box(icon)).x)
  await page.keyboard.press('Escape')
  await expect(popover).toBeHidden()

  // Short enough that neither way holds Content's list: it stays inside the screen, shifted, and scrolls when it must.
  await page.setViewportSize({ width: 1280, height: 400 })
  await icon.click()
  await expect(popover).toBeVisible()
  await expect.poll(async () => {
    const list = await box(popover)
    return list.y >= 0 && list.y + list.height <= 400 + 1
  }).toBe(true)
})

test('in the rail the current screen\'s link in a section\'s popover is marked as the current page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/collections/entry-probe-posts')
  await page.getByTestId('sidebar-collapse').click()
  await page.getByTestId('work-nav').getByRole('button', { name: 'Content', exact: true }).click()
  await expect(page.locator('[data-reka-popper-content-wrapper]').getByRole('link', { name: 'Posts', exact: true })).toHaveAttribute('aria-current', 'page')
})

// In the rail Escape belongs to the rail: it dismisses a tooltip and leaves the group's view for when the sidebar expands.
test('in the rail Escape on an icon dismisses its tooltip and keeps the group\'s view for the expanded sidebar', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/collections/entry-probe-posts')
  await expect(page.getByRole('navigation', { name: 'Entry probe' })).toBeVisible()
  await page.getByTestId('sidebar-collapse').click()
  const home = page.getByTestId('work-nav').getByRole('link', { name: 'Home' })
  await home.focus()
  await expect(page.getByRole('tooltip', { name: 'Home' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  await page.getByTestId('sidebar-collapse').click()
  await expect(page.getByRole('navigation', { name: 'Entry probe' }).getByRole('link', { name: 'Posts', exact: true })).toBeVisible()
})

// A row under the pointer shows the soft tint, but the current one keeps its pill: on a screen of a group, hovering the
// group's icon in the rail leaves the pill's colour as it was.
test('in the rail the icon of the current group keeps its pill under the pointer, and another icon takes the tint', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/collections/entry-probe-posts')
  await page.getByTestId('sidebar-collapse').click()
  await expect(page.getByTestId('sidebar-collapse')).toHaveAccessibleName('Expand sidebar')
  const work = page.getByTestId('work-nav')
  const current = work.locator('[aria-current]', { has: page.locator('[data-slot="linkLeadingIcon"]') }).first()
  await expect(current).toHaveAttribute('aria-current', 'true')
  const pill = (row: Locator) => row.evaluate(element => getComputedStyle(element, '::before').backgroundColor)
  await page.mouse.move(700, 600)
  const resting = await pill(current)
  expect(resting).not.toBe('rgba(0, 0, 0, 0)')
  await current.hover()
  await page.waitForTimeout(300)
  expect(await pill(current)).toBe(resting)
  const other = work.getByRole('link', { name: 'Home' })
  await page.mouse.move(700, 600)
  await page.waitForTimeout(300)
  const idle = await pill(other)
  await other.hover()
  await expect.poll(() => pill(other)).not.toBe(idle)
})

test('the screen is a sheet: a long page scrolls inside it and the top bar stays', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 400 })
  await page.goto('/settings-home')
  const bar = page.getByTestId('top-bar')
  await expect(bar).toBeVisible()
  const sheet = await page.locator('main#main').boundingBox()
  expect(sheet?.y).toBeGreaterThan(0)
  expect((sheet?.y ?? 0) + (sheet?.height ?? 0)).toBeLessThan(400)
  await page.mouse.move(700, 250)
  await page.mouse.wheel(0, 600)
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('main [data-slot="body"]')].some(body => body.scrollTop > 0))).toBe(true)
  await expect(bar).toBeInViewport()
  expect((await bar.boundingBox())?.y).toBeLessThan(20)
  expect(await page.evaluate(() => document.scrollingElement?.scrollTop)).toBe(0)
})

test('the collapsed rail has no accessibility violations', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  await page.getByTestId('sidebar-collapse').click()
  await expect(page.getByTestId('sidebar-collapse')).toHaveAccessibleName('Expand sidebar')
  await expectAccessible(page)
})

test('on a phone the menu has no collapse button', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await page.goto('/')
  await page.getByTestId('bottom-bar-menu').click()
  await expect(page.getByRole('dialog').getByRole('link', { name: 'Home' })).toBeVisible()
  await expect(page.getByRole('dialog').getByTestId('sidebar-collapse')).toBeHidden()
})

// Focus is kept in the rail only for the rail's own menu: a link followed from the top bar's popover leaves it alone.
test('following a link from the popover in the top bar does not move the focus to the sidebar', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  await page.getByTestId('sidebar-collapse').click()
  await page.getByTestId('top-bar-waiting').click()
  const link = page.getByTestId('top-bar-waiting-list').getByRole('link').first()
  await link.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('top-bar-waiting-list')).toBeHidden()
  // The focus guard acts a tick after the screen changes: looked at after two frames.
  await expect.poll(() => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(document.querySelectorAll('#dashboard-sidebar-default :focus').length)))))).toBe(0)
})

/** Takes every pin off the signed-in team member, so the next test starts without any. */
const clearPins = (page: Page) => page.request.put('/api/me/pinned-pages', { data: { paths: [] } })

// A page's top bar pins it under the Inbox as a flat row; the pin is the member's own and survives a reload.
test('a page is pinned from its top bar, shows under the Inbox, stays after a reload and is unpinned again', async ({ page }) => {
  await clearPins(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/organisations')
  const work = page.getByTestId('work-nav')
  const pin = page.getByTestId('top-bar-pin')
  await expect(pin).toHaveAccessibleName('Pin Organisations')
  await expect(pin).toHaveAttribute('aria-pressed', 'false')
  await pin.focus()
  await page.keyboard.press('Enter')
  await expect(pin).toHaveAttribute('aria-pressed', 'true')
  // The name stays; the button keeps the focus, so Enter again unpins.
  await expect(pin).toHaveAccessibleName('Pin Organisations')
  await expect(pin).toBeFocused()
  await expect(page.getByTestId('top-bar-pin-status')).toHaveText('Organisations is pinned under the Inbox.')
  // The page keeps its place on the screen: the section's name, not the pinned row's.
  await expect(page.getByTestId('top-bar-breadcrumbs')).toContainText('Customers')
  await expectAccessible(page)

  // At the sidebar's top level: Home, the Inbox, then the pinned page, before the sections.
  await page.goto('/')
  await expect(work.getByRole('link').nth(2)).toHaveAccessibleName(/^Organisations/)
  await page.reload()
  await expect(work.getByRole('link').nth(2)).toHaveAccessibleName(/^Organisations/)
  await expectAccessible(page)
  await work.getByRole('link', { name: /^Organisations/ }).click()
  await expect(page).toHaveURL(/\/organisations$/)

  await page.getByTestId('top-bar-pin').click()
  await expect(page.getByTestId('top-bar-pin')).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('top-bar-pin-status')).toHaveText('Organisations is no longer pinned.')
  await page.goto('/')
  await expect(work.getByRole('button', { name: 'Customers', exact: true })).toBeVisible()
  await expect(work.getByRole('link', { name: /^Organisations/ })).toHaveCount(0)
})

test('the pinned rows are in the phone menu and the rail too, and a page that cannot be pinned has no pin button', async ({ page }) => {
  await clearPins(page)
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  await expect(page.getByTestId('top-bar-pin')).toHaveCount(0)
  await page.goto('/organisations')
  await page.getByTestId('top-bar-pin').click()
  await expect(page.getByTestId('top-bar-pin')).toHaveAttribute('aria-pressed', 'true')

  await page.getByTestId('sidebar-collapse').click()
  await expect(page.getByTestId('work-nav').getByRole('link', { name: 'Organisations' })).toBeVisible()

  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto('/')
  await page.getByTestId('bottom-bar-menu').click()
  const menu = page.getByRole('dialog', { name: 'Menu' })
  await expect(menu.getByTestId('work-nav').getByRole('link', { name: /^Organisations/ })).toBeVisible()
  await clearPins(page)
})

test('a pin to a page the member can no longer open is dropped from the sidebar, and no more than eight are kept', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  expect((await page.request.put('/api/me/pinned-pages', { data: { paths: ['/organisations', '/no-such-page'] } })).status()).toBe(200)
  await page.goto('/')
  const work = page.getByTestId('work-nav')
  await expect(work.getByRole('link', { name: /^Organisations/ })).toBeVisible()
  await expect(work.getByRole('link')).toHaveCount(3)
  const tooMany = Array.from({ length: 9 }, (_, index) => `/page-${index}`)
  expect((await page.request.put('/api/me/pinned-pages', { data: { paths: tooMany } })).status()).toBe(422)
  expect((await page.request.put('/api/me/pinned-pages', { data: { paths: ['/organisations', '/organisations'] } })).status()).toBe(422)
  await clearPins(page)
})
