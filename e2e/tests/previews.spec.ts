import { expect, test } from '../test.ts'

/*
 * Core previews (C14): a frontend with a preview route (its Preview address in the settings) gets a Preview button on
 * entries of public collections. It opens a 10-minute link in a new tab, and shares a link of days that is listed and
 * can be revoked.
 */
test('previews a draft on a frontend\'s preview route, and shares a link that can be revoked', async ({ page }) => {
  const stamp = Date.now()
  const origin = `https://preview-${stamp}.example.test`
  const name = `Blog ${stamp}`
  const frontend = await (await page.request.post('/api/frontends', { data: { name, address: origin, previewPath: '/preview' } })).json() as { id: string }
  const post = await (await page.request.post('/api/collections/entry-probe-posts', { data: { data: { title: `Draft ${stamp}`, slug: `draft-${stamp}` } } })).json() as { id: string }
  // The frontend isn't real: its preview route answers here.
  await page.context().route(`${origin}/**`, route => route.fulfill({ contentType: 'text/plain', body: 'The site\'s preview' }))
  try {
    await page.goto('/settings')
    await expect(page.getByTestId('frontends').getByText('Previews at /preview').first()).toBeVisible()

    await page.goto(`/collections/entry-probe-posts/${post.id}`)
    await page.getByTestId('preview-button').click()
    const opened = page.context().waitForEvent('page')
    await page.getByRole('menuitem', { name: `Preview on ${name}` }).click()
    const tab = await opened
    await expect.poll(() => tab.url()).toMatch(new RegExp(`^${origin.replaceAll('.', '\\.')}/preview\\?token=`))
    await tab.close()

    // A share link for days: made, listed, revoked.
    await page.getByTestId('preview-button').click()
    await page.getByRole('menuitem', { name: 'Share a preview link…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Share a preview' })
    if (await dialog.getByRole('combobox', { name: 'Frontend' }).count()) {
      await dialog.getByRole('combobox', { name: 'Frontend' }).click()
      await page.getByRole('option', { name, exact: true }).click()
    }
    await dialog.getByRole('button', { name: 'Make the link' }).click()
    await expect(dialog.getByTestId('preview-share-link')).toHaveValue(new RegExp(`^${origin.replaceAll('.', '\\.')}/preview\\?token=`))
    const row = dialog.getByTestId('preview-share-row').filter({ hasText: name })
    await expect(row).toHaveCount(1)
    await row.getByRole('button', { name: 'Revoke' }).click()
    await page.getByRole('alertdialog').or(page.getByRole('dialog', { name: 'Revoke this share link?' })).getByRole('button', { name: 'Revoke' }).click()
    await expect(row.getByText('Revoked')).toBeVisible()
  } finally {
    await page.request.delete(`/api/frontends/${frontend.id}`)
  }
})
