import { readFileSync } from 'node:fs'
import { expect, test } from '../test'
import { withHiddenEnglish } from '../helpers'
import { blocksOf } from '../content'

test('uploads an image and sets its alt text', async ({ page }) => {
  // Alt text per language: the site has English too.
  await withHiddenEnglish(page.request)
  await page.goto('/media')
  await page.locator('input[type="file"]').setInputFiles('fixtures/sky.png')

  const tile = page.getByRole('button', { name: 'sky.png, no alt text' })
  await expect(tile).toBeVisible()
  await tile.click()

  const detail = page.getByRole('dialog', { name: 'sky.png' })
  await detail.getByLabel('Alt text', { exact: true }).fill('Een blauwe lucht in de schemering')
  // English has a field of its own.
  await detail.getByLabel('Alt text (English)').fill('A blue sky at dusk')
  await detail.getByRole('button', { name: 'Save' }).click()
  await expect(detail.getByRole('button', { name: 'Save' })).toBeDisabled()
  await expect.poll(async () => (await (await page.request.get('/api/media?search=sky')).json()).items[0])
    .toMatchObject({ alt: 'Een blauwe lucht in de schemering', translations: { en: { alt: 'A blue sky at dusk' } } })
  await detail.getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('button', { name: 'sky.png', exact: true })).toBeVisible()
})

test('keeps the panel closed when a save is answered after closing it', async ({ page }) => {
  const [item] = await (await page.request.post('/api/media', {
    multipart: { file: { name: 'slow-save.png', mimeType: 'image/png', buffer: readFileSync('fixtures/sky.png') } }
  })).json() as { id: string }[]
  await page.goto('/media')
  await page.getByRole('button', { name: 'slow-save.png, no alt text' }).click()
  const detail = page.getByRole('dialog', { name: 'slow-save.png' })

  // The save's answer is held back until the panel is closed.
  let release!: () => void
  const closed = new Promise<void>(resolve => (release = resolve))
  let saved!: () => void
  const answered = new Promise<void>(resolve => (saved = resolve))
  await page.route(`**/api/media/${item!.id}`, async (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    const response = await route.fetch()
    await closed
    await route.fulfill({ response })
    saved()
  })
  await detail.getByLabel('Alt text', { exact: true }).fill('Een rustige werkplaats')
  await detail.getByRole('button', { name: 'Save' }).click()
  await detail.getByRole('button', { name: 'Close' }).click()
  await expect(detail).toBeHidden()
  release()
  await answered
  await expect(page.getByText('Saved').first()).toBeVisible()

  // The panel stays closed, and the list has the new alt text.
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'slow-save.png', exact: true })).toBeVisible()
  await page.unroute(`**/api/media/${item!.id}`)
})

test('keeps a PDF as a document and links it from a Download block', async ({ page }) => {
  await page.goto('/media')
  await page.locator('input[type="file"]').setInputFiles('fixtures/prijslijst.pdf')
  // A document tile: no alt text asked for.
  const tile = page.getByRole('button', { name: 'prijslijst.pdf', exact: true }).first()
  await expect(tile).toBeVisible()
  await page.getByRole('combobox').filter({ hasText: /All/ }).first().click()
  await page.getByRole('option', { name: 'Documents (PDF)' }).click()
  await expect(tile).toBeVisible()
  await expect(page.getByText('Drop files here or click to choose')).toBeVisible()
  // Its details: no pixels or generated sizes for a document.
  await tile.click()
  const detail = page.getByRole('dialog', { name: 'prijslijst.pdf' })
  await expect(detail).toContainText('application/pdf')
  await expect(detail).not.toContainText('generated sizes')
  await expect(detail).not.toContainText('×')
  await detail.getByRole('button', { name: 'Close' }).click()

  // A page with a Download block (the entry-probe fixture's pages, decision 0013): the file field opens the library
  // with documents only.
  const created = await page.request.post('/api/collections/entry-probe-pages', { data: { data: { title: 'Prijzen', slug: `prijzen-${Date.now()}` } } })
  const { id } = await created.json() as { id: string }
  await page.goto(`/collections/entry-probe-pages/${id}`)
  await page.getByRole('button', { name: 'Add block' }).first().click()
  const picker = page.getByRole('dialog', { name: 'Add block' })
  await picker.getByPlaceholder(/Search/).fill('download')
  await picker.getByPlaceholder(/Search/).press('Enter')
  await page.getByRole('button', { name: 'Choose file: File' }).click()
  const library = page.getByRole('dialog', { name: /Choose/ })
  await library.getByRole('button', { name: 'prijslijst.pdf' }).first().click()
  await library.getByRole('button', { name: 'Use file' }).click()
  await expect(page.getByTestId('file-chosen')).toContainText('prijslijst.pdf')
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect.poll(async () => {
    const entry = await (await page.request.get(`/api/collections/entry-probe-pages/${id}`)).json() as { data: { content: unknown } }
    return blocksOf(entry.data.content as { type: string, props: { file: { mediaId: string } | null } }[])[0]
  }).toMatchObject({ type: 'download', props: { file: { mediaId: expect.any(String) } } })
})

test('sorts and lists the library, and replaces a file in place', async ({ page }) => {
  await page.goto('/media')
  await page.getByRole('button', { name: 'Show as a list' }).click()
  await expect(page.getByTestId('media-list')).toBeVisible()
  await page.getByRole('combobox', { name: 'Sort' }).click()
  await page.getByRole('option', { name: 'Name A–Z' }).click()
  await expect(page.getByTestId('media-list').getByRole('button').first()).toBeVisible()
  // Remembered in this browser.
  await page.reload()
  await expect(page.getByTestId('media-list')).toBeVisible()

  // The sky picture gets a new file; its alt text stays.
  const before = (await (await page.request.get('/api/media?search=sky')).json()).items[0] as { id: string, storageKey: string, alt: string }
  await page.getByTestId('media-list').getByRole('button', { name: /sky/ }).first().click()
  const detail = page.getByRole('dialog')
  await detail.getByTestId('media-replace-input').setInputFiles('fixtures/sky.png')
  await expect(page.getByText('File replaced').first()).toBeVisible()
  const after = await (await page.request.get(`/api/media/${before.id}`)).json() as { storageKey: string, alt: string }
  expect(after.storageKey).not.toBe(before.storageKey)
  expect(after.alt).toBe(before.alt)

  // Cropped in place: the default rectangle keeps the middle 80%.
  await detail.getByRole('button', { name: 'Crop', exact: true }).click()
  await detail.getByTestId('media-cropper').getByRole('button', { name: 'Crop image' }).click()
  await expect(page.getByText('Image cropped').first()).toBeVisible()
  const cropped = await (await page.request.get(`/api/media/${before.id}`)).json() as { width: number, storageKey: string }
  expect(cropped.storageKey).not.toBe(after.storageKey)

  await detail.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('button', { name: 'Show as a grid' }).click()
})
