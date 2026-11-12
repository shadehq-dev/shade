import { readFileSync } from 'node:fs'
import { expect, test } from '../test.ts'
import { withHiddenEnglish } from '../helpers.ts'

test('uploads an image and sets its alt text', async ({ page }) => {
  // Alt text per language: the site has English too.
  await withHiddenEnglish(page.request)
  await page.goto('/media')
  await page.locator('input[type="file"]').setInputFiles('fixtures/sky.png')

  const tile = page.getByRole('button', { name: 'No alt sky.png' })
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
  await expect(page.getByRole('button', { name: 'Een blauwe lucht in de schemering sky.png', exact: true })).toBeVisible()
})

test('keeps the panel closed when a save is answered after closing it', async ({ page }) => {
  const [item] = await (await page.request.post('/api/media', {
    multipart: { file: { name: 'slow-save.png', mimeType: 'image/png', buffer: readFileSync('fixtures/sky.png') } }
  })).json() as { id: string }[]
  await page.goto('/media')
  await page.getByRole('button', { name: 'No alt slow-save.png' }).click()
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
  await expect(page.getByRole('button', { name: /^(?!No alt).*slow-save.png$/ })).toBeVisible()
  await page.unroute(`**/api/media/${item!.id}`)
})

test('keeps a PDF as a document', async ({ page }) => {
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
})

test('keeps an SVG that passes the check as an image, served with its sandbox policy, and refuses a hostile one', async ({ page }) => {
  await page.goto('/media')
  await page.locator('input[type="file"]').setInputFiles('fixtures/voorbeeld-logo.svg')
  const tile = page.getByRole('button', { name: 'No alt voorbeeld-logo.svg' })
  await expect(tile).toBeVisible()
  // A hostile one: refused with the reason, nothing kept.
  await page.locator('input[type="file"]').setInputFiles({ name: 'onload.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1" onload="alert(1)"/>') })
  await expect(page.getByText('"onload.svg" is refused: it has an event attribute (onload, line 1), which runs code.').first()).toBeVisible()
  expect((await (await page.request.get('/api/media?search=onload.svg')).json()).items).toEqual([])

  // Shown as an image (an <img>), filtered with the SVGs, and never cropped.
  // (An SVG with only a viewBox has no natural size of its own; drawn at all is what counts.)
  await expect.poll(() => tile.locator('img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true)
  await page.getByRole('combobox').filter({ hasText: /All/ }).first().click()
  await page.getByRole('option', { name: 'SVG images' }).click()
  await expect(tile).toBeVisible()
  await tile.click()
  const detail = page.getByRole('dialog', { name: 'voorbeeld-logo.svg' })
  await expect(detail).toContainText('image/svg+xml')
  await expect(detail.getByRole('button', { name: 'Crop' })).toHaveCount(0)
  await detail.getByRole('button', { name: 'Close' }).click()

  const item = (await (await page.request.get('/api/media?search=voorbeeld-logo')).json()).items[0] as { url: string, width: number, height: number }
  expect(item).toMatchObject({ width: 120, height: 40 })
  const served = await page.request.get(new URL(item.url).pathname)
  expect(served.headers()['content-type']).toMatch(/^image\/svg\+xml/)
  expect(served.headers()['content-security-policy']).toBe('default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; sandbox')
  expect(served.headers()['x-content-type-options']).toBe('nosniff')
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

test('shows a wide logo whole in its tile, and remembers the tile size', async ({ page }) => {
  await page.goto('/media')
  await page.locator('input[type="file"]').setInputFiles({
    name: 'wide-logo.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="48" viewBox="0 0 200 48"><rect width="200" height="48" fill="#171717"/><text x="100" y="32" font-size="24" text-anchor="middle" fill="#fafafa">Voorbeeld</text></svg>')
  })
  const tile = page.getByRole('button', { name: 'No alt wide-logo.svg' })
  await expect(tile).toBeVisible()

  // Contained, not cropped: the whole logo shows, centred on the tile.
  const img = tile.locator('img')
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true)
  expect(await img.evaluate(el => getComputedStyle(el).objectFit)).toBe('contain')

  // Three sizes, medium first; the grid gets fewer columns as the tiles grow.
  const sizes = page.getByRole('group', { name: 'Tile size' })
  await expect(sizes.getByRole('button', { name: 'Medium tiles' })).toHaveAttribute('aria-pressed', 'true')
  const grid = page.getByTestId('media-grid')
  const columns = () => grid.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)
  const medium = await columns()
  await sizes.getByRole('button', { name: 'Small tiles' }).click()
  await expect.poll(columns).toBeGreaterThan(medium)
  // Keyboard: the buttons are reached with Tab and pressed with Enter or Space.
  await sizes.getByRole('button', { name: 'Large tiles' }).focus()
  await page.keyboard.press('Enter')
  await expect(sizes.getByRole('button', { name: 'Large tiles' })).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(columns).toBeLessThan(medium)

  // Remembered in this browser.
  await page.reload()
  await expect(page.getByRole('group', { name: 'Tile size' }).getByRole('button', { name: 'Large tiles' })).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(columns).toBeLessThan(medium)
  // Sizes only apply to the grid: the list has none.
  await page.getByRole('button', { name: 'Show as a list' }).click()
  await expect(page.getByRole('group', { name: 'Tile size' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Show as a grid' }).click()
})

test('says where an image is used could not be loaded, instead of "Not used anywhere" (codebase review F7)', async ({ page }) => {
  let fail = true
  await page.route('**/api/media/*/usage', route => (fail ? route.fulfill({ status: 500, json: { error: { code: 'INTERNAL', message: 'Something went wrong' } } }) : route.fallback()))
  await page.goto('/media')
  // A name of its own: other tests upload sky.png too.
  await page.locator('input[type="file"]').setInputFiles({ name: 'usage-check.png', mimeType: 'image/png', buffer: readFileSync('fixtures/sky.png') })
  await page.getByRole('button', { name: 'No alt usage-check.png' }).click()
  const detail = page.getByRole('dialog', { name: 'usage-check.png' })
  const alert = detail.getByRole('alert').filter({ hasText: 'This could not be loaded.' })
  await expect(alert).toBeVisible()
  await expect(detail.getByText('Not used anywhere.')).toHaveCount(0)

  fail = false
  await alert.getByRole('button', { name: 'Try again' }).click()
  await expect(alert).toHaveCount(0)
  await expect(detail.getByText('Not used anywhere.')).toBeVisible()
})
