import { expect, test, type Browser, type Page } from '../test.ts'

/*
 * What happens to an open screen when the session ends or maintenance starts (review P3): the draft stays, the person
 * is told, and signing out asks about unsaved changes before it ends anything.
 */

/** A post to edit, and its editor open with a changed title. */
async function openChangedPost(page: Page, stamp: number) {
  const post = await (await page.request.post('/api/collections/entry-probe-posts', { data: { data: { title: `Sessie ${stamp}`, slug: `sessie-${stamp}` } } })).json() as { id: string }
  await page.goto(`/collections/entry-probe-posts/${post.id}`)
  const title = page.getByRole('textbox', { name: /^Title/ })
  await expect(title).toHaveValue(`Sessie ${stamp}`)
  await title.fill(`Sessie ${stamp} (changed)`)
  return { id: post.id, title }
}

/** A signed-in editor of their own (from an address of their own: the sign-in rate limit), so the admin's session stays. */
async function signedInEditor(page: Page, browser: Browser, stamp: number, address: string) {
  const email = `session-editor-${stamp}@shade.test`
  const password = `pw-${crypto.randomUUID()}`
  expect((await page.request.post('/api/team', { data: { email, name: 'Ed Session', role: 'editor', password } })).ok()).toBe(true)
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': address } })
  const editor = await context.newPage()
  await editor.goto('/login')
  await editor.getByLabel('Email').fill(email)
  await editor.getByLabel('Password').fill(password)
  await editor.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(editor).not.toHaveURL(/\/login/)
  return { editor, context }
}

test('a session that ends mid-use is said, and the draft stays on the screen', async ({ page }) => {
  const stamp = Date.now()
  const { title } = await openChangedPost(page, stamp)

  // The cookie goes (a session that ended, a deactivated editor): the next save is refused.
  await page.context().clearCookies()
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByTestId('session-ended-banner')).toContainText('Your session has ended')
  await expect(title).toHaveValue(`Sessie ${stamp} (changed)`)
  await expect(page).toHaveURL(/\/collections\/entry-probe-posts\//)
})

test('maintenance that starts mid-use takes an editor to the "back soon" screen at once', async ({ page, browser }) => {
  const stamp = Date.now()
  const { editor, context } = await signedInEditor(page, browser, stamp, '203.0.113.141')
  try {
    await editor.goto('/media')
    await expect(editor.getByRole('link', { name: 'Media' }).first()).toBeVisible()
    expect((await page.request.put('/api/maintenance', { data: { on: true, message: 'Zo terug.' } })).ok()).toBe(true)
    // Any call of the admin (here a read; the polls are 30 seconds apart) learns of it.
    await editor.evaluate(() => {
      const app = window as unknown as { $fetch: (url: string) => Promise<unknown> }
      void app.$fetch('/api/media').catch(() => {})
    })
    await expect(editor).toHaveURL(/\/maintenance$/, { timeout: 5000 })
    await expect(editor.getByTestId('maintenance-message')).toHaveText('Zo terug.')
  } finally {
    await page.request.put('/api/maintenance', { data: { on: false } })
    await context.close()
  }
})

test('signing out asks about unsaved changes first: keeping them leaves the session as it was', async ({ page, browser }) => {
  const stamp = Date.now()
  const { editor, context } = await signedInEditor(page, browser, stamp, '203.0.113.142')
  try {
    const { title } = await openChangedPost(editor, stamp)
    await editor.getByRole('button', { name: 'Ed Session' }).click()
    await editor.getByRole('menuitem', { name: 'Sign out' }).click()
    const dialog = editor.getByRole('dialog', { name: 'Leave without saving?' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Keep editing' }).click()
    await expect(title).toHaveValue(`Sessie ${stamp} (changed)`)
    // Still signed in: the server still knows the session, and the draft saves.
    expect((await editor.request.get('/api/auth/me')).status()).toBe(200)
    await editor.getByRole('button', { name: 'Save draft' }).click()
    await expect(editor.getByText('Draft saved').first()).toBeVisible()
    await expect(editor.getByTestId('session-ended-banner')).toHaveCount(0)

    // Discarding signs out: the session ends and the tab starts over at the sign-in page.
    await title.fill(`Sessie ${stamp} (again)`)
    await editor.getByRole('button', { name: 'Ed Session' }).click()
    await editor.getByRole('menuitem', { name: 'Sign out' }).click()
    // The sign-in page shows first (the question comes before anything ends), then the session ends: wait for that.
    const signedOut = editor.waitForResponse(response => response.url().endsWith('/api/auth/logout') && response.request().method() === 'POST')
    await editor.getByRole('dialog', { name: 'Leave without saving?' }).getByRole('button', { name: 'Discard changes' }).click()
    expect((await signedOut).ok()).toBe(true)
    await expect(editor).toHaveURL(/\/login/)
    await expect(editor.getByRole('heading', { name: 'Sign in to SHADE' })).toBeVisible()
    expect((await editor.request.get('/api/auth/me')).status()).toBe(401)
  } finally {
    await context.close()
  }
})
