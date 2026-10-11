import { expect, test } from '@playwright/test'

test('renders the home page with every block, in Dutch', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveTitle('Welkom · Voorbeeld')
  await expect(page.locator('html')).toHaveAttribute('lang', 'nl')
  await expect(page.getByRole('heading', { level: 1, name: 'Welkom bij Voorbeeld' })).toBeVisible()

  // Theme variables reach the page.
  const primary = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--color-primary').trim())
  expect(primary).toBe('#2563eb')

  // The hero image is copied into the build, with its Dutch alt text and responsive sources.
  const image = page.getByRole('img', { name: 'Een blauwe lucht' })
  await expect(image).toBeVisible()
  expect(await image.getAttribute('src')).toMatch(/^\/media\//)
  expect(await image.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  expect(await page.locator('picture source[type="image/webp"]').first().getAttribute('srcset')).toMatch(/^\/media\/.+ \d+w/)

  // Rich text: safe links only (the javascript: link renders as text).
  await expect(page.getByRole('heading', { level: 2, name: 'Ons verhaal' })).toBeVisible()
  await expect(page.locator('strong', { hasText: 'snelle' })).toBeVisible()
  await expect(page.getByText('Lees meer')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Lees meer' })).toHaveCount(0)

  // Layout blocks, features, FAQ (accordion and JSON-LD), CTA.
  await expect(page.locator('#werkwijze')).toBeVisible()
  await expect(page.getByText('Links', { exact: true })).toBeVisible()
  await expect(page.getByText('Rechts', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Wat we doen' })).toBeVisible()
  await page.getByText('Wat kost het?').click()
  await expect(page.getByText('Dat hangt ervan af.')).toBeVisible()
  const jsonLd = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent() ?? '{}')
  expect(jsonLd).toMatchObject({ '@type': 'FAQPage', 'mainEntity': [{ name: 'Wat kost het?' }] })
  await expect(page.getByRole('link', { name: 'Neem contact op' })).toHaveAttribute('href', '/over-ons')

  // Header and footer from the layout.
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Over ons' })).toHaveAttribute('href', '/over-ons')
  await expect(page.getByText(`© ${new Date().getFullYear()} Voorbeeld`)).toBeVisible()
})

test('serves every language at its own path', async ({ page }) => {
  await page.goto('/en')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByRole('heading', { level: 1, name: 'Welcome to Example' })).toBeVisible()
  await expect(page.getByRole('img', { name: 'A blue sky' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'About us' })).toHaveAttribute('href', '/en/about-us')
  // Untranslated text falls back to Dutch.
  await expect(page.getByRole('heading', { name: 'Wat we doen' })).toBeVisible()
  await expect(page.locator('link[rel="alternate"][hreflang="nl"]')).toHaveAttribute('href', 'http://localhost:4322')

  await page.goto('/en/about-us')
  await expect(page).toHaveTitle('About us · Voorbeeld')

  const sitemap = await (await page.request.get('/sitemap.xml')).text()
  for (const path of ['', '/over-ons', '/en', '/en/about-us']) expect(sitemap).toContain(`<loc>http://localhost:4322${path}</loc>`)
})

test('works on a phone: the menu opens', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await page.goto('/')
  const link = page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Over ons' })
  await expect(link).toBeHidden()
  await page.getByRole('button', { name: 'Menu' }).click()
  await expect(link).toBeVisible()
})
