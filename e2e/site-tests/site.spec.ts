import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { PREVIEW_FILE } from '../site-paths'

// Every page carries a Content-Security-Policy; nothing a test does on the site may break it. Chromium logs each
// blocked script, style, image or call as "Refused to …".
const refused = new WeakMap<object, string[]>()
test.beforeEach(async ({ page }, testInfo) => {
  // The test-consent plugin is on, so the consent banner asks on every page. Visitors in the other tests have
  // chosen already, so it covers nothing they click.
  if (!testInfo.title.startsWith('consent banner')) {
    await page.addInitScript(() => localStorage.setItem('shade-consent', JSON.stringify({ asked: ['test-consent.embed'], granted: [], at: new Date().toISOString() })))
  }
  const list: string[] = []
  refused.set(page, list)
  page.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) list.push(`${page.url()}: ${message.text()}`)
  })
})
test.afterEach(({ page }) => {
  expect(refused.get(page)).toEqual([])
})

test('every built page has a Content-Security-Policy without unsafe inline scripts', async ({ page }) => {
  await page.goto('/')
  const policy = await page.locator('meta[http-equiv="content-security-policy"]').getAttribute('content')
  expect(policy).toMatch(/script-src 'self' 'wasm-unsafe-eval'/)
  expect(policy).not.toMatch(/script-src[^;]*unsafe-inline/)
  expect(policy).toContain('object-src \'none\'')
})

test('renders a block an uploaded plugin built from existing blocks, with its values (decision 0040)', async ({ page }) => {
  await page.goto('/afspraak')
  await expect(page.getByRole('heading', { name: 'Nu: Zeilcursus' })).toBeVisible()
  await expect(page.getByText('Voor maar € 99')).toBeVisible()
})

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

  // The List shows every published page, ordered by title, with the item's title bound into each card.
  const titles = await page.locator('.shade-list__item h2').allTextContents()
  expect(titles.map(text => text.trim())).toEqual(['Aanmelden', 'Afspraak maken', 'Bestelling', 'Niet gevonden', 'Nieuws', 'Over ons', 'Welkom', 'Winkel', 'Winkelwagen', 'Zoeken'])

  // Header and footer from the layout.
  await expect(page.getByRole('navigation', { name: 'Hoofdmenu' }).getByRole('link', { name: 'Over ons' })).toHaveAttribute('href', '/over-ons')
  await expect(page.getByText(`© ${new Date().getFullYear()} Voorbeeld`)).toBeVisible()

  // Icons are inlined at build time: the feature's anchor, and GitHub's logo named for screen readers.
  await expect(page.locator('.shade-features__item svg.shade-icon')).toHaveCount(1)
  await expect(page.getByRole('link', { name: 'GitHub' })).toHaveAttribute('href', 'https://github.com/shadecms')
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
  // Shared links need an absolute image URL; the image is copied into the build.
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /^http:\/\/localhost:4322\/media\/.+/)

  await page.goto('/en/about-us')
  // The English title template (settings per language).
  await expect(page).toHaveTitle('About us · Example')

  // One sitemap per language, with the translations as alternates (decision 0015).
  const index = await (await page.request.get('/sitemap.xml')).text()
  expect(index).toContain('<loc>http://localhost:4322/sitemap-nl.xml</loc>')
  expect(index).toContain('<loc>http://localhost:4322/sitemap-en.xml</loc>')
  const dutch = await (await page.request.get('/sitemap-nl.xml')).text()
  const english = await (await page.request.get('/sitemap-en.xml')).text()
  for (const path of ['', '/over-ons']) expect(dutch).toContain(`<loc>http://localhost:4322${path}</loc>`)
  for (const path of ['/en', '/en/about-us']) expect(english).toContain(`<loc>http://localhost:4322${path}</loc>`)
  expect(english).not.toContain('<loc>http://localhost:4322/over-ons</loc>')
  expect(dutch).toContain('hreflang="en" href="http://localhost:4322/en/about-us"')
  expect(english).toContain('hreflang="x-default" href="http://localhost:4322/over-ons"')
})

test('the first Tab offers a skip link in the page language, which jumps to the content', async ({ page }) => {
  await page.goto('/')
  await page.keyboard.press('Tab')
  const skip = page.getByRole('link', { name: 'Naar de inhoud' })
  await expect(skip).toBeFocused()
  await expect(skip).toBeInViewport()
  await page.keyboard.press('Enter')
  await expect(page.locator('main')).toBeFocused()

  await page.goto('/en')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused()
  await expect(page.getByRole('navigation', { name: 'Language' })).toHaveCount(0) // a list, named, not a navigation
  await expect(page.getByRole('list', { name: 'Language' })).toBeVisible()
})

test('works on a phone: the menu opens', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await page.goto('/')
  const link = page.getByRole('navigation', { name: 'Hoofdmenu' }).getByRole('link', { name: 'Over ons' })
  await expect(link).toBeHidden()
  await page.getByRole('button', { name: 'Menu' }).click()
  await expect(link).toBeVisible()
})

/**
 * Hosts the preview like the page editor does: an iframe on a page of the admin (its sign-in page, a real admin
 * page with the admin's Content-Security-Policy, which must allow framing the site's preview).
 */
async function openEditorStandIn(page: Page, api: string) {
  await page.goto(`${api}/login`)
  await page.waitForLoadState('networkidle')
}

test('renders live updates with the token the editor renews', async ({ page }) => {
  const { api, preview } = JSON.parse(readFileSync(PREVIEW_FILE, 'utf8')) as { api: string, preview: string }
  await openEditorStandIn(page, api)
  const send = (message: Record<string, unknown>) => page.evaluate(({ message, origin }) => {
    document.querySelector('iframe')!.contentWindow!.postMessage({ source: 'shade', v: 1, ...message }, origin)
  }, { message, origin: new URL(preview).origin })
  await page.evaluate(async (src) => {
    const ready = new Promise<void>(resolve => window.addEventListener('message', (event) => {
      if (event.data?.type === 'ready') resolve()
    }))
    const frame = document.createElement('iframe')
    frame.src = src
    frame.style.width = '1000px'
    frame.style.height = '600px'
    document.body.append(frame)
    await ready
  }, preview)
  const frame = page.frames().find(candidate => candidate.url().includes('/preview'))!
  const paragraph = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
  const update = (text: string) => send({ type: 'update', content: [{ id: 'live', type: 'rich-text', variant: 'plain', props: { width: 'normal', content: paragraph(text) } }], media: {} })

  // A token the server refuses: the update is not shown.
  await send({ type: 'token', token: 'not-a-valid-token' })
  await update('Met een verlopen token')
  await page.waitForTimeout(500)
  expect(await frame.locator('main').textContent()).not.toContain('Met een verlopen token')
  // A renewed token (here the original, still valid): live updates work again, without reloading.
  await send({ type: 'token', token: new URL(preview).searchParams.get('token')! })
  await update('Met een vernieuwd token')
  await expect(frame.locator('main')).toContainText('Met een vernieuwd token')
})

test('shows the unsaved header and footer of the layout editor in the preview (decision 0008)', async ({ page }) => {
  const { api, preview } = JSON.parse(readFileSync(PREVIEW_FILE, 'utf8')) as { api: string, preview: string }
  await openEditorStandIn(page, api)
  await page.evaluate(async (src) => {
    const ready = new Promise<void>(resolve => window.addEventListener('message', (event) => {
      if (event.data?.type === 'ready') resolve()
    }))
    const frame = document.createElement('iframe')
    frame.src = src
    frame.style.width = '1000px'
    frame.style.height = '600px'
    document.body.append(frame)
    await ready
  }, preview)
  const frame = page.frames().find(candidate => candidate.url().includes('/preview'))!
  const send = (message: Record<string, unknown>) => page.evaluate(({ message, origin }) => {
    document.querySelector('iframe')!.contentWindow!.postMessage({ source: 'shade', v: 1, ...message }, origin)
  }, { message, origin: new URL(preview).origin })

  await send({ type: 'layout', footer: { columns: [], social: [], copyright: '© {year} Live voettekst' } })
  await expect(frame.locator('footer.site-footer')).toContainText('Live voettekst')
  await send({ type: 'layout', navigation: { items: [{ label: 'Nieuw menu-item', link: { kind: 'url', url: '/nieuws', newTab: false }, children: [] }], cta: null } })
  await expect(frame.locator('header.site-header')).toContainText('Nieuw menu-item')
  // The page itself is untouched.
  await expect(frame.locator('main')).not.toBeEmpty()
})

test('shows the current year in the footer, also when the site was built last year', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2031-01-02T10:00:00Z'))
  await page.goto('/')
  await expect(page.locator('footer.site-footer')).toContainText('© 2031 Voorbeeld')
})

test('follows the theme editor in the preview', async ({ page }) => {
  const { api, preview } = JSON.parse(readFileSync(PREVIEW_FILE, 'utf8')) as { api: string, preview: string }
  // Host the preview like the admin does: an iframe on the CMS origin, talking through the bridge.
  await openEditorStandIn(page, api)
  await page.evaluate(async (src) => {
    const ready = new Promise<void>(resolve => window.addEventListener('message', (event) => {
      if (event.data?.type === 'ready') resolve()
    }))
    const frame = document.createElement('iframe')
    frame.src = src
    frame.style.width = '1000px'
    frame.style.height = '600px'
    document.body.append(frame)
    await ready
    frame.contentWindow!.postMessage({
      source: 'shade',
      v: 1,
      type: 'theme',
      theme: {
        colors: { primary: '#dc2626', primaryContrast: '#ffffff', secondary: '#0f172a', accent: '#f59e0b', background: '#ffffff', surface: '#f8fafc', text: '#0f172a', muted: '#64748b', border: '#e2e8f0' },
        fonts: { heading: 'Georgia, serif', body: 'system-ui, sans-serif', mono: 'monospace' },
        typeScale: { base: 18, ratio: 1.2 },
        spacingUnit: 4,
        radius: 0,
        containerWidth: 1000
      }
    }, new URL(src).origin)
  }, preview)

  const frame = page.frames().find(candidate => candidate.url().includes('/preview'))!
  await expect.poll(() => frame.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--color-primary').trim())).toBe('#dc2626')
  expect(await frame.evaluate(() => getComputedStyle(document.querySelector('h1')!).fontFamily)).toContain('Georgia')

  // The unsaved custom CSS (decision 14) is shown too, last, so it wins over the theme.
  await page.evaluate((src) => {
    document.querySelector('iframe')!.contentWindow!.postMessage({ source: 'shade', v: 1, type: 'css', css: 'h1 { letter-spacing: 7px; }' }, new URL(src).origin)
  }, preview)
  await expect.poll(() => frame.evaluate(() => getComputedStyle(document.querySelector('h1')!).letterSpacing)).toBe('7px')
  // CSS that could not be saved is ignored.
  await page.evaluate((src) => {
    document.querySelector('iframe')!.contentWindow!.postMessage({ source: 'shade', v: 1, type: 'css', css: '</style><script>alert(1)</script>' }, new URL(src).origin)
  }, preview)
  await page.waitForTimeout(300)
  expect(await frame.evaluate(() => getComputedStyle(document.querySelector('h1')!).letterSpacing)).toBe('7px')
})

test('a visitor sends a message with the contact form', async ({ page }) => {
  const { api, admin } = JSON.parse(readFileSync(PREVIEW_FILE, 'utf8')) as { api: string, admin: { email: string, password: string } }
  await page.goto('/over-ons')
  // A form from the form builder (decision 0025: the contact form plugin merged into forms).
  const form = page.locator('form[data-shade-form]')
  await form.getByLabel('Naam').fill('Ann de Vries')
  await form.getByLabel('E-mail').fill('ann@example.test')
  await form.getByLabel('Bericht').fill('Zijn jullie zaterdag open?')
  await form.getByLabel('Ik ga akkoord met de privacyverklaring.').check()
  // People take a moment to fill in a form; faster is treated as a bot.
  await page.waitForTimeout(3100)
  await form.getByRole('button', { name: 'Verstuur' }).click()
  await expect(form.getByRole('status')).toHaveText('Bedankt, we antwoorden snel.')

  // It arrived: sign in to the admin and read the form's submissions, new and with the consent given.
  await page.goto(`${api}/login`)
  await page.getByLabel('Email').fill(admin.email)
  await page.getByLabel('Password').fill(admin.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).not.toHaveURL(/\/login/)
  const forms = await (await page.request.get(`${api}/api/collections/forms`)).json() as { items: { id: string, data: { title: string } }[] }
  const contact = forms.items.find(item => item.data.title === 'Contact')!
  const inbox = await (await page.request.get(`${api}/api/forms/${contact.id}/submissions`)).json() as { items: { answers: { value: string }[], pageId: string | null, read: boolean }[] }
  expect(inbox.items[0]!.answers.map(answer => answer.value)).toEqual(['Ann de Vries', 'ann@example.test', 'Zijn jullie zaterdag open?'])
  expect(inbox.items[0]).toMatchObject({ read: false, consent: { text: 'Ik ga akkoord met de privacyverklaring.', at: expect.any(String) } })
  expect(inbox.items[0]!.pageId).not.toBeNull()
})

test('a visitor books an appointment at a free time', async ({ page }) => {
  const { api, admin } = JSON.parse(readFileSync(PREVIEW_FILE, 'utf8')) as { api: string, admin: { email: string, password: string } }
  await page.goto('/afspraak')
  const form = page.locator('form[data-booking]')
  // Free times load from the visitor API, grouped per day.
  const first = form.getByRole('radio').first()
  await expect(first).toBeVisible()
  const start = await first.getAttribute('value')
  await first.check()
  await form.getByLabel('Naam').fill('Ann de Vries')
  await form.getByLabel('E-mail').fill('ann@example.test')
  await page.waitForTimeout(3100)
  await form.getByRole('button', { name: 'Boek' }).click()
  await expect(form.getByRole('status')).toHaveText('Je afspraak staat vast.')
  // That time is no longer offered.
  await expect(form.locator(`input[value="${start}"]`)).toHaveCount(0)

  await page.goto(`${api}/login`)
  await page.getByLabel('Email').fill(admin.email)
  await page.getByLabel('Password').fill(admin.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).not.toHaveURL(/\/login/)
  const appointments = await (await page.request.get(`${api}/api/plugins/appointments/appointments`)).json() as { name: string, start: string }[]
  expect(appointments).toMatchObject([{ name: 'Ann de Vries', start }])
})

test('a visitor signs up, signs in and out on the account page', async ({ page }) => {
  const { visitor } = JSON.parse(readFileSync(PREVIEW_FILE, 'utf8')) as { visitor: { email: string, password: string } }
  await page.goto('/account')
  await expect(page.getByRole('heading', { name: 'Inloggen' })).toBeVisible()

  // Signing up asks to confirm the address first.
  const signUp = page.locator('form[data-form="sign-up"]')
  await signUp.getByLabel('Naam').fill('Bob Jansen')
  await signUp.getByLabel('E-mail').fill(`bob-${Date.now()}@voorbeeld.test`)
  await signUp.getByLabel('Wachtwoord').fill('een-lang-wachtwoord')
  await signUp.getByRole('button', { name: 'Account maken' }).click()
  await expect(page.getByRole('status')).toContainText('bevestigen')

  // A wrong password is refused; the right one signs in, and the session lasts a reload.
  const signIn = page.locator('form[data-form="sign-in"]')
  await signIn.getByLabel('E-mail').fill(visitor.email)
  await signIn.getByLabel('Wachtwoord').fill('niet-het-wachtwoord')
  await signIn.getByRole('button', { name: 'Inloggen' }).click()
  await expect(page.getByRole('status')).toContainText('klopt niet')
  await signIn.getByLabel('Wachtwoord').fill(visitor.password)
  await signIn.getByRole('button', { name: 'Inloggen' }).click()
  await expect(page.getByText('Ingelogd als')).toContainText('Ann de Vries')
  await page.reload()
  await expect(page.getByText('Ingelogd als')).toContainText('Ann de Vries')

  // Their own data, as a file: their account, and nobody else's.
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Mijn gegevens downloaden' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('my-data.json')
  const data = JSON.parse(readFileSync(await file.path(), 'utf8')) as { email: string, kinds: { key: string }[] }
  expect(data.email).toBe(visitor.email.toLowerCase())
  expect(data.kinds.map(kind => kind.key)).toContain('visitor-account')

  // A personal block on a static page knows who is signed in (a server island); the page itself does not.
  await page.goto('/aanmelden')
  await expect(page.locator('.shade-account')).toContainText('Hallo Ann de Vries.')
  const html = await (await page.request.get('/aanmelden')).text()
  expect(html).not.toContain('Ann de Vries')

  await page.goto('/account')
  await page.getByRole('button', { name: 'Uitloggen' }).click()
  await expect(page.getByRole('heading', { name: 'Inloggen' })).toBeVisible()
  await page.goto('/aanmelden')
  await expect(page.locator('.shade-account')).toContainText('Heb je een account?')
})

test('a visitor sends a form from the form builder', async ({ page }) => {
  const { api, admin } = JSON.parse(readFileSync(PREVIEW_FILE, 'utf8')) as { api: string, admin: { email: string, password: string } }
  await page.goto('/aanmelden')
  const form = page.locator('form[data-shade-form]')
  await form.getByLabel('Naam').fill('Ann de Vries')
  await form.getByLabel('Aantal personen').fill('3')
  await form.getByLabel('Dag').selectOption('Zondag')
  await page.waitForTimeout(3100)
  await form.getByRole('button', { name: 'Aanmelden' }).click()
  await expect(form.getByRole('status')).toHaveText('Je bent aangemeld.')

  await page.goto(`${api}/login`)
  await page.getByLabel('Email').fill(admin.email)
  await page.getByLabel('Password').fill(admin.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).not.toHaveURL(/\/login/)
  const forms = await (await page.request.get(`${api}/api/collections/forms`)).json() as { items: { id: string }[] }
  const submissions = await (await page.request.get(`${api}/api/forms/${forms.items[0]!.id}/submissions`)).json() as { items: { answers: { label: string, value: string }[] }[] }
  expect(submissions.items[0]!.answers).toEqual([
    { id: 'f0', label: 'Naam', value: 'Ann de Vries' },
    { id: 'f1', label: 'Aantal personen', value: '3' },
    { id: 'f2', label: 'Dag', value: 'Zondag' }
  ])
})

test.describe('analytics', () => {
  // Headless Chrome says so in its user agent, and bots are not counted: browse as an ordinary browser.
  test.use({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' })

  test('counts a page view without cookies', async ({ page, context }) => {
    const { api, admin } = JSON.parse(readFileSync(PREVIEW_FILE, 'utf8')) as { api: string, admin: { email: string, password: string } }
    const hit = page.waitForRequest(request => request.url().endsWith('/api/v1/visitor/analytics/hit'))
    await page.goto('/nieuws')
    // A beacon's body is not visible to the test; what it counted is checked below.
    await hit
    expect(await context.cookies()).toEqual([])

    await page.goto(`${api}/login`)
    await page.getByLabel('Email').fill(admin.email)
    await page.getByLabel('Password').fill(admin.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page).not.toHaveURL(/\/login/)
    await expect.poll(async () => {
      const report = await (await page.request.get(`${api}/api/analytics?days=7`)).json() as { pages: { path: string }[] }
      return report.pages.map(row => row.path)
    }).toContain('/nieuws')
  })
})

test('a customer buys from the shop and pays', async ({ page }) => {
  const { api, admin } = JSON.parse(readFileSync(PREVIEW_FILE, 'utf8')) as { api: string, admin: { email: string, password: string } }
  // The product grid: prices from the products, a button for the single-variant mug.
  await page.goto('/winkel')
  const mug = page.locator('.product-grid__item').filter({ hasText: 'Mok' })
  await expect(mug).toContainText('€ 12,50')
  await expect(page.locator('.product-grid__item').filter({ hasText: 'Poster' })).toContainText('vanaf € 15,00')
  await mug.getByRole('button', { name: 'In winkelwagen' }).click()

  // The poster's own page (the products' template) lets you choose a size.
  await page.locator('.product-grid__item').filter({ hasText: 'Poster' }).getByRole('link', { name: 'Bekijken' }).click()
  await expect(page).toHaveURL(/\/winkel\/poster$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Poster')
  await page.getByLabel('Kies').selectOption('POS-L')
  await expect(page.locator('.add-to-cart__price')).toHaveText('€ 25,00 incl. btw')
  await page.getByRole('button', { name: 'In winkelwagen' }).click()
  await expect(page.getByRole('status')).toHaveText('Toegevoegd.')

  // The cart, at today's prices with shipping, then the delivery details and on to "Mollie".
  await page.goto('/winkelwagen')
  const cart = page.locator('[data-cart]')
  await expect(cart.locator('tr[data-sku]')).toHaveCount(2)
  await expect(cart).toContainText('€ 42,45')
  // Prices include VAT: everything here is at 21%, shipping too (decision 0028): 4245 × 21 / 121 = 737.
  await expect(cart.getByRole('row', { name: /Waarvan btw 21%/ })).toContainText('€ 7,37')
  await cart.getByLabel('Naam', { exact: true }).fill('Ann de Vries')
  await cart.getByLabel('E-mail').fill('ann@example.test')
  await cart.getByLabel('Straat en huisnummer').fill('Voorbeeldstraat 1')
  await cart.getByLabel('Postcode').fill('1011 AB')
  await cart.getByLabel('Plaats').fill('Amsterdam')
  await cart.getByLabel('Ik ga akkoord met de algemene voorwaarden.').check()
  await cart.getByRole('button', { name: 'Afrekenen' }).click()
  await expect(page.getByText('Te betalen: € 42.45')).toBeVisible()
  await page.getByRole('button', { name: 'Betalen' }).click()

  // Back on the order page: paid, and the cart is empty.
  await expect(page).toHaveURL(/\/bestelling\?order=/)
  await expect(page.locator('[data-order-status]')).toContainText('Bedankt, je bestelling is betaald.')
  expect(await page.evaluate(() => localStorage.getItem('shade-cart'))).toBeNull()

  // In the admin: one paid order, and the mug's stock went down.
  await page.goto(`${api}/login`)
  await page.getByLabel('Email').fill(admin.email)
  await page.getByLabel('Password').fill(admin.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).not.toHaveURL(/\/login/)
  const orders = await (await page.request.get(`${api}/api/plugins/commerce/orders`)).json() as { items: { status: string, totalCents: number }[] }
  expect(orders.items).toMatchObject([{ status: 'paid', totalCents: 4245, terms: { text: 'Ik ga akkoord met de algemene voorwaarden.' } }])
  const stock = await (await page.request.get(`${api}/api/plugins/commerce/stock-levels`)).json() as { sku: string, onHand: number }[]
  expect(stock.find(row => row.sku === 'MOK')?.onHand).toBe(4)
})

test('the cart adds the weight surcharge once the parcel is heavy enough (decision 0030)', async ({ page }) => {
  // A large poster weighs 2 kg; from 5 kg the shop adds € 3,00 to the € 4,95 shipping.
  await page.goto('/winkelwagen')
  await page.evaluate(() => localStorage.setItem('shade-cart', JSON.stringify([{ sku: 'POS-L', quantity: 2 }])))
  await page.reload()
  const shipping = page.locator('[data-cart]').getByRole('row', { name: /Verzending/ })
  await expect(shipping).toContainText('€ 4,95')
  await page.locator('[data-cart]').getByLabel('Aantal van Poster — Groot').fill('3')
  await page.locator('[data-cart]').getByLabel('Aantal van Poster — Groot').press('Tab')
  await expect(shipping).toContainText('€ 7,95')
  await page.evaluate(() => localStorage.removeItem('shade-cart'))
})

test('offers a PDF from the site itself', async ({ page }) => {
  await page.goto('/nieuws')
  const link = page.locator('.shade-download__link')
  await expect(link).toContainText('Prijslijst')
  await expect(link).toContainText(/PDF, \d+ kB/)
  const href = await link.getAttribute('href')
  expect(href).toMatch(/^\/media\/.+\.pdf$/)
  const file = await page.request.get(href!)
  expect(file.ok()).toBe(true)
  expect((await file.body()).subarray(0, 5).toString()).toBe('%PDF-')
})

test('searches the site in its language', async ({ page }) => {
  await page.goto('/zoeken')
  const box = page.getByPlaceholder('Waar ben je naar op zoek?')
  await box.fill('verhaal')
  // The home page has "Ons verhaal" in its content; the header and footer are not indexed.
  await expect(page.locator('.pagefind-ui__result-link').first()).toHaveAttribute('href', /^\/$/)
  await box.fill('zaterdagochtend-bestaat-niet')
  await expect(page.locator('.pagefind-ui__message')).toContainText(/0|Geen/)
})

test('shows items as cards with the chosen fields, filtered', async ({ page }) => {
  await page.goto('/zoeken')
  const cards = page.locator('.shade-cards__item')
  // Sorted by title; the search page itself is hidden from search engines and filtered out.
  await expect(cards.locator('.shade-cards__heading')).toHaveText(['Aanmelden', 'Afspraak maken', 'Niet gevonden', 'Nieuws', 'Over ons', 'Welkom', 'Winkel'])
  await expect(cards.nth(4).locator('[data-field="slug"]')).toHaveText('Adresover-ons')
  await expect(cards.nth(4).locator('.shade-cards__label')).toHaveText('Adres')
})

test('gives every post its own page from the template', async ({ page }) => {
  // The news page's cards link to the post's page; dates in the page's language.
  await page.goto('/nieuws')
  await expect(page.locator('.shade-cards__item [data-field="date"]')).toHaveText('1 oktober 2026')
  await page.getByRole('link', { name: 'Nieuw fietsenrek' }).click()
  await expect(page).toHaveURL(/\/nieuws\/nieuw-fietsenrek$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Nieuw fietsenrek')
  await expect(page.getByText('Vanaf maandag liggen er tien extra plekken.')).toBeVisible()
  await expect(page).toHaveTitle(/Nieuw fietsenrek/)
  expect(await page.locator('meta[name="description"]').getAttribute('content')).toBe('De voorbeeld heeft een nieuw fietsenrek.')

  // In English at its translated address; the template itself is not a page.
  await page.goto('/en/news/new-bike-rack')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('New bike rack')
  expect((await page.request.get('/sjabloon-bericht')).status()).toBe(404)
  const sitemap = await (await page.request.get('/sitemap-nl.xml')).text()
  expect(sitemap).toContain('/nieuws/nieuw-fietsenrek</loc>')
  expect(sitemap).not.toContain('sjabloon')
})

test('fills a data block inside a List with its own items', async ({ page }) => {
  await page.goto('/nieuws')
  await expect(page.getByText('Geen kaarten')).toHaveCount(0)
  await expect(page.locator('main').getByRole('heading', { name: 'Over ons', level: 3 })).toBeVisible()
})

test('sends old addresses on', async ({ page }) => {
  await page.goto('/team')
  await expect(page).toHaveURL(/\/over-ons$/)
  await expect(page).toHaveTitle('Over ons · Voorbeeld')
  // The build also writes the redirect for Caddy, which answers it with a real 301 (astro preview here has no Caddy).
  const rules = await (await page.request.get('/redirects.caddy')).text()
  const name = /(@redirect\d+) path \/team \/team\//.exec(rules)?.[1]
  expect(name).toBeTruthy()
  expect(rules).toContain(`redir ${name} /over-ons 301`)
})

test('sends old addresses with unusual characters on', async ({ page }) => {
  await page.goto('/caf%C3%A9')
  await expect(page).toHaveURL(/\/over-ons$/)
  const rules = await (await page.request.get('/redirects.caddy')).text()
  expect(rules).toContain(' path /café /café/')
})

test('shows the editable not-found page for unknown paths', async ({ page }) => {
  const response = await page.goto('/bestaat-niet')
  expect(response?.status()).toBe(404)
  await expect(page.getByText('Deze pagina is verhuisd of bestaat niet meer.')).toBeVisible()
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/)
  for (const file of ['/sitemap-nl.xml', '/sitemap-en.xml']) expect(await (await page.request.get(file)).text()).not.toContain('/404')
})

test('the language switcher block links to the page in every language', async ({ page }) => {
  await page.goto('/over-ons')
  const switcher = page.getByRole('navigation', { name: 'Lees dit in' })
  await expect(switcher.getByRole('link', { name: 'Nederlands' })).toHaveAttribute('aria-current', 'page')
  await switcher.getByRole('link', { name: 'English' }).click()
  await expect(page).toHaveURL(/\/en\/about-us$/)
})

test('a data block that is always up to date shows a post published after the build', async ({ page, browser }) => {
  const { api, admin } = JSON.parse(readFileSync(PREVIEW_FILE, 'utf8')) as { api: string, admin: { email: string, password: string } }
  // The cards come from a server island, not from the built page.
  const island = page.waitForResponse(response => response.url().includes('/_server-islands/'))
  await page.goto('/nieuws')
  expect((await island).headers()['cache-control']).toBe('public, max-age=60')
  const cards = page.locator('.shade-cards').first()
  await expect(cards).toContainText('Nieuw fietsenrek')
  await expect(cards).not.toContainText('Late voorbeeld news')

  // Publish a post through the API; the site is not rebuilt.
  await page.goto(`${api}/login`)
  await page.getByLabel('Email').fill(admin.email)
  await page.getByLabel('Password').fill(admin.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).not.toHaveURL(/\/login/)
  const created = await (await page.request.post(`${api}/api/collections/posts`, { data: { data: { title: 'Late voorbeeld news', slug: `late-${Date.now()}`, date: '2026-12-01', excerpt: 'After the build.' } } })).json() as { id: string }
  expect((await page.request.post(`${api}/api/collections/posts/${created.id}/publish`, { data: {} })).ok()).toBe(true)

  // A visitor who comes now (the island is cached for a minute per browser) sees it.
  const visitor = await browser.newPage()
  await visitor.goto('/nieuws')
  await expect(visitor.locator('.shade-cards').first()).toContainText('Late voorbeeld news')
  await visitor.close()
})

test('consent banner: asks before anything that needs consent, and keeps the choice in the browser', async ({ page }) => {
  await page.goto('/')
  const banner = page.getByRole('region', { name: 'Jouw privacy' })
  await expect(banner).toBeVisible()
  const box = banner.getByRole('checkbox', { name: /Testinsluitingen/ })
  await expect(box).not.toBeChecked()
  expect(await page.evaluate(() => (window as unknown as { shadeConsent: { has: (key: string) => boolean } }).shadeConsent.has('test-consent.embed'))).toBe(false)

  // Allowing it tells the page's scripts at once, and is kept in the browser only.
  const granted = page.evaluate(() => new Promise<string[]>(resolve => document.addEventListener('shade:consent', event => resolve((event as CustomEvent<{ granted: string[] }>).detail.granted), { once: true })))
  await box.check()
  await banner.getByRole('button', { name: 'Keuze opslaan' }).click()
  expect(await granted).toEqual(['test-consent.embed'])
  await expect(banner).toBeHidden()
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem('shade-consent')))!)).toMatchObject({ asked: ['test-consent.embed'], granted: ['test-consent.embed'] })

  // The next page does not ask again; Privacy settings reopens it with the choice, and Only necessary takes it back.
  await page.reload()
  await expect(banner).toBeHidden()
  expect(await page.evaluate(() => (window as unknown as { shadeConsent: { has: (key: string) => boolean } }).shadeConsent.has('test-consent.embed'))).toBe(true)
  await page.getByRole('button', { name: 'Privacy-instellingen' }).click()
  await expect(box).toBeChecked()
  await banner.getByRole('button', { name: 'Alleen noodzakelijk' }).click()
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem('shade-consent')))!).granted).toEqual([])

  // In English on English pages.
  await page.evaluate(() => localStorage.removeItem('shade-consent'))
  await page.goto('/en')
  const english = page.getByRole('region', { name: 'Your privacy' })
  await expect(english.getByRole('checkbox', { name: /Test embeds/ })).toBeVisible()
  await expect(english.getByRole('button', { name: 'Allow all' })).toBeVisible()
})

test('serves the web fonts of the theme from the site itself', async ({ page }) => {
  await page.goto('/')
  const css = await page.evaluate(() => [...document.querySelectorAll('style')].map(style => style.textContent).join(''))
  const url = /@font-face\{font-family:"Voorbeeld Sans";src:url\("([^"]+)"\) format\("woff2"\);font-weight:100 900/.exec(css)?.[1]
  expect(url).toMatch(/^\/media\/.+\.woff2$/)
  const file = await page.request.get(url!)
  expect(file.ok()).toBe(true)
  expect((await file.body()).subarray(0, 4).toString()).toBe('wOF2')
})

test('applies the client CSS last, on top of the theme and the blocks', async ({ page }) => {
  await page.goto('/')
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--client-check').trim())).toBe('yes')
  // The last stylesheet of the page, so it wins.
  expect(await page.evaluate(() => [...document.styleSheets].at(-1)?.ownerNode instanceof HTMLStyleElement && (document.styleSheets[document.styleSheets.length - 1]!.ownerNode as HTMLElement).hasAttribute('data-client-css'))).toBe(true)
})

test('builds the not-found and account pages in every language', async ({ page }) => {
  // Caddy serves /en/404/ for missing English paths (caddy.spec.ts); here it is opened directly.
  await page.goto('/en/404')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/)

  await page.goto('/en/account')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByRole('heading', { level: 1, name: 'My account' })).toBeVisible()
  await expect(page).toHaveTitle('My account · Example')
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
})

test('the page editor previews unsaved changes live', async ({ page }) => {
  const { api, homeId, admin } = JSON.parse(readFileSync(PREVIEW_FILE, 'utf8')) as { api: string, homeId: string, admin: { email: string, password: string } }
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.goto(`${api}/login`)
  await page.getByLabel('Email').fill(admin.email)
  await page.getByLabel('Password').fill(admin.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).not.toHaveURL(/\/login/)
  await page.goto(`${api}/pages/${homeId}`)

  const preview = page.frameLocator('iframe')
  await expect(preview.getByRole('heading', { level: 1, name: 'Welkom bij Voorbeeld' })).toBeVisible()
  // Drafts load media from the CMS, on another origin.
  await expect.poll(() => preview.getByRole('img', { name: 'Een blauwe lucht' }).evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)

  // Edit the hero in the inspector: the preview shows it before anything is saved.
  await page.getByTestId('outline').getByRole('button', { name: /^Hero/ }).click()
  await page.getByRole('textbox', { name: /^Headline/ }).fill('Live bewerkt')
  await expect(preview.getByRole('heading', { level: 1, name: 'Live bewerkt' })).toBeVisible()

  // Clicking a block in the preview selects it in the editor.
  await preview.getByRole('heading', { name: 'Vragen' }).click()
  await expect(page.getByRole('textbox', { name: /^Headline/ })).toHaveValue('Vragen')
})

test('a block of an installed plugin package is built with the site', async ({ page }) => {
  // The dev-probe package's component, fetched from the API before the build and compiled with the site (15.3).
  await page.goto('/afspraak')
  const hello = page.getByTestId('dev-probe-hello')
  await expect(hello).toHaveText('Hallo uit een pakket')
  // Its own scoped style, on the theme's variables.
  expect(await hello.evaluate(element => getComputedStyle(element).color)).not.toBe('')
})
