import { expect, test } from '../test'
import { e2eAuthFile } from '../servers'

test('edits and publishes the footer', async ({ page }) => {
  const copyright = `© {year} Sky ${Date.now()}`
  await page.goto('/collections/footer')
  await expect(page).toHaveURL(/\/collections\/footer\/singleton$/)
  await expect(page.getByRole('heading', { name: 'Footer' })).toBeVisible()

  await page.getByRole('textbox', { name: 'Copyright' }).fill(copyright)
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled()

  await page.getByRole('button', { name: 'Publish' }).click()
  await expect(page.getByText('published', { exact: true })).toBeVisible()

  await page.reload()
  await expect(page.getByRole('textbox', { name: 'Copyright' })).toHaveValue(copyright)
})

test('publishes when Publish is clicked while the save is still on its way', async ({ page }) => {
  const copyright = `© {year} Haast ${Date.now()}`
  await page.goto('/collections/footer/singleton')
  await expect(page.getByRole('heading', { name: 'Footer' })).toBeVisible()
  // The save waits until Publish has been clicked, as on a busy server: the publish used to be dropped then.
  let release = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/collections/footer/*', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    await held
    await route.continue()
  })

  await page.getByRole('textbox', { name: 'Copyright' }).fill(copyright)
  await page.getByRole('button', { name: 'Save draft' }).click()
  const published = page.waitForResponse(response => response.request().method() === 'POST' && /\/api\/collections\/footer\/[^/]+\/publish$/.test(response.url()))
  await page.getByRole('button', { name: 'Publish' }).click()
  release()
  expect((await published).ok()).toBe(true)
  await expect(page.getByText('published', { exact: true })).toBeVisible()
  const footer = await (await page.request.get('/api/collections/footer/singleton')).json() as { data: { copyright: string }, meta: { publishedVersionId: string, latestVersionId: string } }
  expect(footer.data.copyright).toBe(copyright)
  expect(footer.meta.publishedVersionId).toBe(footer.meta.latestVersionId)
})

test('keeps the footer title in view next to the "Unpublished changes" badge, wide and narrow', async ({ page }) => {
  // Published, then changed again: the badge reads "Unpublished changes", its longest text.
  type Footer = { id: string, data: Record<string, unknown>, meta: { latestVersionId: string | null } }
  const read = async () => await (await page.request.get('/api/collections/footer/singleton')).json() as Footer
  const save = async (copyright: string) => {
    const footer = await read()
    expect((await page.request.put(`/api/collections/footer/${footer.id}`, { data: { data: { ...footer.data, copyright }, baseVersionId: footer.meta.latestVersionId } })).ok()).toBe(true)
    return footer.id
  }
  const id = await save(`© {year} Werkplaats ${Date.now()}`)
  expect((await page.request.post(`/api/collections/footer/${id}/publish`)).ok()).toBe(true)
  await save(`© {year} Werkplaats later ${Date.now()}`)

  // The footer shares the screen with its preview: at 1280 px its editor is 480 px wide. At 390 px, a phone.
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/collections/footer/singleton')
    const editor = page.locator('[id$="-panel-entry-footer-singleton"]')
    const badge = editor.getByText('Unpublished changes', { exact: true })
    await expect(badge).toBeVisible()
    const title = editor.getByRole('heading', { name: 'Footer' })
    await expect(title).toBeVisible()
    const titleBox = (await title.boundingBox())!
    // The whole word, not squeezed to nothing.
    expect(titleBox.width).toBeGreaterThanOrEqual(await title.evaluate(element => element.scrollWidth))
    expect(titleBox.width).toBeGreaterThan(20)
    // Nothing on top of the title, the badge or each other.
    const boxes = [titleBox, (await badge.boundingBox())!]
    for (const name of ['Collapse sidebar', 'Expand sidebar', 'Save draft', 'Publish']) {
      const button = editor.getByRole('button', { name, exact: true })
      if (await button.isVisible()) boxes.push((await button.boundingBox())!)
    }
    const overlap = (a: typeof titleBox, b: typeof titleBox) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
    for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) expect(overlap(a, b)).toBe(false)
    // Everything fits the screen: no horizontal scrolling.
    expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(width)
  }
  await page.setViewportSize({ width: 1280, height: 720 })
})

test('lets the button labels give way before a long title between 576 and 896 px of editor, and places the status from the start', async ({ browser }) => {
  // Dutch: its labels are the longer ones.
  const context = await browser.newContext({ storageState: e2eAuthFile(test.info().parallelIndex), locale: 'nl-NL' })
  const page = await context.newPage()
  // Notes whether the status ever got a row of its own, from the first render of each page on (a script in the page:
  // the tests are typed without the DOM).
  await page.addInitScript(`
    window.statusRowSeen = false
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="entry-status-row"]')) window.statusRowSeen = true
    }).observe(document, { childList: true, subtree: true })
  `)
  const statusRowSeen = () => page.evaluate('window.statusRowSeen')
  const stamp = Date.now()
  const title = `Een heel lange titel voor een bericht over de voorbeeld en de werkplaats ${stamp}`
  const post = await (await page.request.post('/api/collections/posts', { data: { data: { title, slug: `lange-titel-${stamp}` } } })).json() as { id: string }
  const editor = page.locator(`[id$="-panel-entry-posts-${post.id}"]`)
  const heading = editor.getByRole('heading', { name: title })
  const saveLabel = editor.getByText('Concept opslaan', { exact: true })

  // Below 1024 px the sidebar is a drawer, so the editor is as wide as the window. At 600 px the labels would leave
  // the title under 160 px: they give way, the title keeps at least that. At 860 px there is room for both.
  for (const { width, labels } of [{ width: 600, labels: false }, { width: 860, labels: true }]) {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(`/collections/posts/${post.id}`)
    await expect(heading).toBeVisible()
    await expect(editor.getByTestId('entry-status-row')).toBeVisible()
    await expect(editor.getByRole('button', { name: 'Concept opslaan' })).toBeVisible()
    if (labels) await expect(saveLabel).toBeVisible()
    else await expect(saveLabel).toBeHidden()
    const titleBox = (await heading.boundingBox())!
    expect(titleBox.width).toBeGreaterThanOrEqual(160)
    // Still too long to show whole: the title truncates, last.
    expect(await heading.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true)
    // The buttons sit beside the title, inside the editor, and nothing scrolls sideways.
    const buttons = (await editor.locator('[data-slot="root"] > [data-slot="right"]').first().boundingBox())!
    expect(buttons.x).toBeGreaterThanOrEqual(titleBox.x + titleBox.width)
    expect(buttons.x + buttons.width).toBeLessThanOrEqual(width)
    expect(await page.locator('html').evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(width)
  }

  // A wide editor (1280 px window, 1040 px editor) shows the status in its navbar from the first render: no row that
  // comes and goes on load.
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(`/collections/posts/${post.id}`)
  await expect(heading).toBeVisible()
  await expect(editor.getByText('concept', { exact: true })).toBeVisible()
  expect(await statusRowSeen()).toBe(false)
  await context.close()
})

test('keeps what is typed while the save is on its way', async ({ page }) => {
  // A post, not the footer: an unpublished change to the footer would show in the next tests.
  const stamp = Date.now()
  const post = await (await page.request.post('/api/collections/posts', { data: { data: { title: `Onderweg ${stamp}`, slug: `onderweg-${stamp}` } } })).json() as { id: string }
  await page.goto(`/collections/posts/${post.id}`)
  let release = () => {}
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(`**/api/collections/posts/${post.id}`, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    await held
    await route.continue()
  })

  const field = page.getByRole('textbox', { name: /^Title/ })
  await field.fill(`Eerst ${stamp}`)
  await page.getByRole('button', { name: 'Save draft' }).click()
  const saved = page.waitForResponse(response => response.request().method() === 'PUT')
  await field.fill(`Daarna ${stamp}`)
  release()
  await saved
  await expect(page.getByText('Draft saved').first()).toBeVisible()
  // The second text is still in the form, waiting for the next save.
  await expect(field).toHaveValue(`Daarna ${stamp}`)
  await expect(page.getByText('Unsaved', { exact: true })).toBeVisible()
  await page.unrouteAll()
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect.poll(async () => ((await (await page.request.get(`/api/collections/posts/${post.id}`)).json()) as { data: { title: string } }).data.title)
    .toBe(`Daarna ${stamp}`)
})

test('opens the navigation and the footer from the sidebar', async ({ page }) => {
  await page.goto('/')
  const sidebar = page.getByRole('navigation').first()
  await page.getByRole('link', { name: 'Navigation', exact: true }).click()
  await expect(page).toHaveURL(/\/collections\/navigation\/singleton$/)
  await expect(page.getByRole('heading', { name: 'Navigation' })).toBeVisible()
  await page.getByRole('link', { name: 'Footer', exact: true }).click()
  await expect(page).toHaveURL(/\/collections\/footer\/singleton$/)
  await expect(page.getByRole('heading', { name: 'Footer' })).toBeVisible()
  await expect(sidebar).toBeVisible()
})

test('offers to overwrite when someone else saved the entry meanwhile', async ({ page, context }) => {
  const stamp = Date.now()
  const post = await (await page.request.post('/api/collections/posts', { data: { data: { title: `Botsing ${stamp}`, slug: `botsing-${stamp}` } } })).json() as { id: string }
  await page.goto(`/collections/posts/${post.id}`)
  const other = await context.newPage()
  await other.goto(`/collections/posts/${post.id}`)
  await other.getByRole('textbox', { name: /^Title/ }).fill(`Hun titel ${stamp}`)
  await other.getByRole('button', { name: 'Save draft' }).click()
  await expect(other.getByText('Draft saved').first()).toBeVisible()

  await page.getByRole('textbox', { name: /^Title/ }).fill(`Mijn titel ${stamp}`)
  await page.getByRole('button', { name: 'Save draft' }).click()
  const dialog = page.getByRole('dialog', { name: 'Someone else saved this entry' })
  await expect(dialog.getByRole('button', { name: 'Reload their version' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Overwrite with mine' }).click()
  await expect.poll(async () => (await (await page.request.get(`/api/collections/posts/${post.id}`)).json() as { data: { title: string } }).data.title).toBe(`Mijn titel ${stamp}`)
  await other.close()
})

test('filters a collection by a range of dates', async ({ page }) => {
  const stamp = Date.now()
  for (const [title, date] of [[`Oud ${stamp}`, '2024-03-01'], [`Nieuw ${stamp}`, '2026-03-01']] as const) {
    expect((await page.request.post('/api/collections/posts', { data: { data: { title, slug: `${title.toLowerCase().replace(' ', '-')}`, date } } })).ok()).toBe(true)
  }
  await page.goto('/collections/posts')
  await page.getByRole('textbox', { name: 'Search…' }).fill(String(stamp))
  await expect(page.getByRole('row').filter({ hasText: String(stamp) })).toHaveCount(2)
  await page.getByLabel('Date from').fill('2025-01-01')
  await expect(page.getByRole('row').filter({ hasText: `Nieuw ${stamp}` })).toHaveCount(1)
  await expect(page.getByRole('row').filter({ hasText: `Oud ${stamp}` })).toHaveCount(0)
  await page.getByLabel('Date from').fill('')
  await page.getByLabel('Date up to and including').fill('2024-12-31')
  await expect(page.getByRole('row').filter({ hasText: `Oud ${stamp}` })).toHaveCount(1)
  await expect(page.getByRole('row').filter({ hasText: `Nieuw ${stamp}` })).toHaveCount(0)
})

test('links the navigation button to a post, chosen in the link picker (cleanup step 4)', async ({ page }) => {
  const stamp = Date.now()
  const title = `Open dag ${stamp}`
  const post = await (await page.request.post('/api/collections/posts', { data: { data: { title, slug: `open-dag-${stamp}` } } })).json() as { id: string }
  // A run before this one (--repeat-each) left a post in the button's link: clear it, so the field offers to choose one.
  const navigation = await (await page.request.get('/api/collections/navigation/singleton')).json() as { id: string, data: { cta?: Record<string, unknown> }, meta: { latestVersionId: string | null } }
  if (navigation.data.cta?.link) {
    const cta = { ...navigation.data.cta, link: undefined }
    expect((await page.request.put(`/api/collections/navigation/${navigation.id}`, { data: { data: { ...navigation.data, cta }, baseVersionId: navigation.meta.latestVersionId } })).ok()).toBe(true)
  }
  await page.goto('/collections/navigation/singleton')
  await expect(page.getByRole('heading', { name: 'Navigation' })).toBeVisible()

  // The button's link is the form's last link field.
  await page.getByRole('button', { name: 'Choose link' }).last().click()
  await page.getByRole('combobox', { name: 'Kind of page' }).click()
  await page.getByRole('option', { name: 'Posts' }).click()
  await page.getByRole('button', { name: 'Search…', exact: true }).click()
  await page.getByPlaceholder('Search…').last().fill(title)
  await page.getByRole('option', { name: new RegExp(title) }).click()
  await page.getByRole('button', { name: 'Apply' }).click()
  // The link field's button shows the post (the picker's own select, closed, holds it too).
  await expect(page.getByRole('button', { name: title }).first()).toBeVisible()

  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect.poll(async () => ((await (await page.request.get('/api/collections/navigation/singleton')).json()) as { data: { cta: { link: unknown } } }).data.cta.link)
    .toEqual({ kind: 'entry', collection: 'posts', id: post.id, newTab: false })
})
