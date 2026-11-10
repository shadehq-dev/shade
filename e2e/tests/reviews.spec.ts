import { expect, test } from '../test.ts'

/*
 * Review workflows (decision 0012): a writer whose role may edit pages but not publish them submits a page for review;
 * a reviewer sends it back with a comment the writer sees in the editor, then approves the next request, which
 * publishes the submitted version. The pages are the entry-probe fixture's (decision 0013).
 */
test('a writer submits for review, a reviewer sends back and then approves', async ({ page, browser }) => {
  const stamp = Date.now()
  const email = `writer-${stamp}@example.test`
  const password = `a-long-enough-password-${stamp}`
  const title = `Opening hours ${stamp}`

  const role = await page.request.post('/api/roles', { data: { key: `writer-${stamp}`, name: `Writer ${stamp}`, actions: ['content.read', 'collections.entry-probe-pages.read', 'collections.entry-probe-pages.create', 'collections.entry-probe-pages.update', 'media.read'] } })
  expect(role.ok()).toBe(true)
  const user = await page.request.post('/api/team', { data: { email, name: 'Wendy Writer', role: 'editor', password, customRole: `writer-${stamp}` } })
  expect(user.ok()).toBe(true)
  const created = await page.request.post('/api/collections/entry-probe-pages', { data: { data: { title, slug: `opening-hours-${stamp}` } } })
  expect(created.ok()).toBe(true)
  const { id } = await created.json() as { id: string }

  // Wendy signs in from an address of her own (the sign-in rate limit counts per address).
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'x-forwarded-for': '203.0.113.37' } })
  const wendy = await context.newPage()
  await wendy.goto('/login')
  await wendy.getByLabel('Email').fill(email)
  await wendy.getByLabel('Password').fill(password)
  await wendy.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(wendy).not.toHaveURL(/\/login/)

  // No Publish for her: Submit for review instead.
  await wendy.goto(`/collections/entry-probe-pages/${id}`)
  await expect(wendy.getByRole('button', { name: 'Publish', exact: true })).toHaveCount(0)
  await wendy.getByTestId('review-submit').click()
  const submit = wendy.getByRole('dialog', { name: 'Submit for review' })
  await submit.getByLabel('Note for the reviewer').fill('Ready for the weekend')
  await submit.getByRole('button', { name: 'Submit for review' }).click()
  await expect(wendy.getByTestId('review-status')).toContainText('Waiting for review')
  expect((await wendy.request.post(`/api/collections/entry-probe-pages/${id}/publish`, { data: {} })).status()).toBe(403)

  // The reviewer sends it back.
  await page.goto('/reviews')
  const card = page.getByTestId(`review-${id}`)
  // The screen loads its whole queue (requests and the AI's changes) before it renders: with three workers busy that
  // first load can take longer than the default 5 seconds. The request itself is in by now (Wendy saw it waiting).
  await expect(card.getByText('Ready for the weekend')).toBeVisible({ timeout: 15_000 })
  await card.getByRole('button', { name: 'Compare' }).click()
  await expect(page.getByRole('dialog', { name: `Changes in ${title}` })).toBeVisible()
  await page.keyboard.press('Escape')
  await card.getByRole('button', { name: 'Send back' }).click()
  const sendBack = page.getByRole('dialog', { name: `Send ${title} back?` })
  await sendBack.getByLabel('Comment').fill('Add the holiday hours')
  await sendBack.getByRole('button', { name: 'Send back' }).click()
  await expect(card).toHaveCount(0)

  // Wendy sees why, and submits again.
  await wendy.reload()
  await expect(wendy.getByTestId('review-status')).toContainText('Add the holiday hours')
  await wendy.getByTestId('review-submit').click()
  await wendy.getByRole('dialog', { name: 'Submit for review' }).getByRole('button', { name: 'Submit for review' }).click()
  await expect(wendy.getByTestId('review-status')).toContainText('Waiting for review')

  // Approved: the page is live.
  await page.reload()
  await card.getByRole('button', { name: 'Approve and publish' }).click()
  await page.getByRole('dialog', { name: `Approve ${title}?` }).getByRole('button', { name: 'Approve and publish' }).click()
  await expect(card).toHaveCount(0)
  const live = await (await page.request.get(`/api/collections/entry-probe-pages/${id}`)).json() as { meta: { status: string } }
  expect(live.meta.status).toBe('published')
  await context.close()
})
