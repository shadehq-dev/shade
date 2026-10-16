/**
 * Builds and serves the public site for the site browser tests (site.config.ts):
 * 1. A fresh database `<db>_site` with an admin, a read token, an image, and published content in Dutch and
 *    English: a home page with every block type, an about page, navigation and footer.
 * 2. The built API (`pnpm --filter @shadecms/api build` first; it serves the built admin too).
 * 3. `astro build` of apps/site against that API, then `astro preview` on SITE_PORT.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getBlock, registerBlock, setRuntimeBlocks } from '@shadecms/shade/blocks'
import {
  createApiToken,
  createLocalStorage,
  createRedirect,
  createThemePreviewLink,
  createVault,
  updateEmailSettings,
  ensureCalendar,
  updateCalendar,
  createVisitorAuth,
  updateVisitorAccountSettings,
  updateAnalyticsSettings,
  updatePaymentSettings,
  registerDataSource,
  createUser,
  noopHooks,
  pluginBlockDefinition,
  publishEntry,
  saveEntry,
  createEntry,
  registerCollectionActions,
  SYSTEM_ACTOR_ID,
  updateMedia,
  updateClientCss,
  getTheme,
  updateTheme,
  updateSettings,
  uploadMedia,
  type ServiceContext
} from '@shadecms/shade/core'
import { builtinCollections, registerCollections } from '@shadecms/shade/collections'
import { createDb, runMigrations, tables } from '@shadecms/shade/db'

import { PLUGINS } from '@shadecms/shade/plugins/catalog'
import { helloBlock } from '../shade/platform/plugins/fixtures/package-probe/shared/block'
import { PACKAGE_TEST_KEY } from './fixtures/trusted-keys'
import { PREVIEW_FILE } from './site-paths'
import { startFakeMollie } from './fake-mollie'
import { startSiteImages } from './site-images'

const root = fileURLToPath(new URL('..', import.meta.url))
const serverEntry = `${root}apps/api/dist/server.mjs`
const uploads = `${root}e2e/.data/site-uploads`
const apiPort = process.env.SITE_API_PORT ?? '4311'
const sitePort = process.env.SITE_PORT ?? '4322'
const molliePort = Number(process.env.SITE_MOLLIE_PORT ?? '4313')
const apiUrl = `http://localhost:${apiPort}`
const siteUrl = `http://localhost:${sitePort}`
const appSecret = randomBytes(48).toString('base64')

const children: ChildProcess[] = []
const stop = () => children.forEach(child => child.kill('SIGTERM'))
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
process.on('exit', stop)

async function prepareDatabase(serverUrl: string): Promise<string> {
  const url = new URL(serverUrl)
  const name = `${url.pathname.slice(1) || 'shade'}_site`
  const server = createDb(serverUrl, { max: 1 })
  try {
    await server.$client.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
    await server.$client.unsafe(`CREATE DATABASE "${name}"`)
  } finally {
    await server.$client.end()
  }
  url.pathname = `/${name}`
  return url.toString()
}

const text = (value: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }] })

/** Seeds the content and returns a read token for the build. */
async function seed(databaseUrl: string): Promise<string> {
  // The content model as the API has it: built-ins and the catalog's collections (the shop's products).
  const collections = [...builtinCollections, ...PLUGINS.flatMap(plugin => plugin.collections ?? [])]
  registerCollections(collections)
  registerCollectionActions(collections)
  // Plugin blocks (the contact form) can be placed on pages.
  for (const plugin of PLUGINS) for (const block of plugin.blocks?.definitions ?? []) if (!getBlock(block.type)) registerBlock(block)
  for (const plugin of PLUGINS) for (const source of plugin.dataSources ?? []) registerDataSource(source)
  const db = createDb(databaseUrl, { max: 1 })
  const ctx: ServiceContext = {
    db,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Site test' },
    via: 'cli',
    storage: createLocalStorage({ root: uploads, publicBaseUrl: `${apiUrl}/uploads` }),
    deploy: { request: () => {}, flush: async () => {} },
    hooks: noopHooks,
    // The API's own vault, so the email settings it reads are the ones sealed here.
    vault: createVault(appSecret, 'shade:plugin-settings')
  }
  try {
    await runMigrations(db, `${root}shade/platform/db/migrations`)
    const password = randomBytes(18).toString('base64url')
    const admin = await createUser(ctx, { email: 'site@shade.test', name: 'Site Admin', role: 'admin', password })
    await updateSettings(ctx, {
      siteName: 'Voorbeeld',
      siteUrl,
      languages: { default: 'nl', others: [{ code: 'en', visible: true }] },
      defaultSeo: { titleTemplate: '%s · Voorbeeld', description: 'Het voorbeeld van SHADE', image: null },
      // English pages get their own site name and title template (known issue 3.7).
      translations: { en: { siteName: 'Example', titleTemplate: '%s · Example' } }
    })
    const image = await uploadMedia(ctx, { filename: 'sky.png', data: new Uint8Array(readFileSync(`${root}e2e/fixtures/sky.png`)) })
    await updateMedia(ctx, image.id, { alt: 'Een blauwe lucht', translations: { en: { alt: 'A blue sky' } } })
    const picture = { mediaId: image.id }
    // The default social image: shared links show it (absolute URL in og:image).
    await updateSettings(ctx, { defaultSeo: { titleTemplate: '%s · Voorbeeld', description: 'Het voorbeeld van SHADE', image: picture } })
    // The client's own CSS (decision 0018): a harmless custom property the tests can read.
    await updateClientCss(ctx, { css: ':root { --client-check: yes; }' })
    // A self-hosted web font (a stand-in file with the WOFF2 signature): the build copies it into the site.
    const font = await uploadMedia(ctx, { filename: 'test-font.woff2', data: new Uint8Array(readFileSync(`${root}e2e/fixtures/test-font.woff2`)) })
    await updateTheme(ctx, { ...(await getTheme(ctx)), webFonts: [{ family: 'Voorbeeld Sans', mediaId: font.id, weight: 'variable', style: 'normal' }] })
    const priceList = await uploadMedia(ctx, { filename: 'prijslijst.pdf', data: new Uint8Array(readFileSync(`${root}e2e/fixtures/prijslijst.pdf`)) })

    // A contact form from the form builder (decision 0025): email set up (to a host that does not exist: submissions
    // are kept, the notification waits for a retry), and the form on the about page.
    await updateEmailSettings(ctx, { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'site@voorbeeld.test', smtp: { host: 'smtp.mail.invalid', port: 587, secure: false, username: '' } })
    const contactForm = await createEntry(ctx, 'forms', { data: {
      title: 'Contact',
      fields: [{ label: 'Naam', type: 'text', required: true }, { label: 'E-mail', type: 'email', required: true }, { label: 'Bericht', type: 'textarea', required: true }],
      submitLabel: 'Verstuur',
      successMessage: 'Bedankt, we antwoorden snel.',
      consent: 'Ik ga akkoord met de privacyverklaring.',
      notify: 'info@voorbeeld.test'
    } })
    await publishEntry(ctx, 'forms', contactForm.id, {})
    const form = { id: 'contact', type: 'form', variant: 'card', props: { form: contactForm.id, headline: 'Mail ons', intro: '' } }
    const switcher = { id: 'languages', type: 'language-switcher', variant: 'inline', props: { label: 'Lees dit in' } }
    const about = await createEntry(ctx, 'pages', { data: { title: 'Over ons', slug: 'over-ons', content: [switcher, form] } })
    const aboutEn = await saveEntry(ctx, 'pages', about.id, { data: { title: 'About us', slug: 'about-us' }, baseVersionId: about.meta.latestVersionId, locale: 'en' })
    await publishEntry(ctx, 'pages', about.id, { versionId: aboutEn.meta.latestVersionId! } as never)
    const toAbout = { kind: 'page', pageId: about.id, newTab: false }

    // Appointments: switched on, open every day 08:00–20:00 in half hours, and a booking block on /afspraak.
    // On, with one consent category: the banner shows (switched on here, loaded by SHADE_TEST_PLUGINS below).
    await db.insert(tables.plugins).values({ name: 'test-consent', enabled: true, settings: {} })
    await db.insert(tables.plugins).values({ name: 'appointments', enabled: true, settings: { recipients: 'kapper@voorbeeld.test' } })
    const calendar = await ensureCalendar(ctx, 'appointments', 'default', 'Appointments')
    const day = [{ from: '08:00', to: '20:00' }]
    await updateCalendar(ctx, calendar.id, { slotMinutes: 30, capacity: 1, week: [day, day, day, day, day, day, day], noticeMinutes: 0, daysAhead: 30 })
    // An uploaded plugin with a block built from existing blocks (decision 0040), switched on, on /afspraak. The API
    // loads it from the database at start; here its block is registered so the page can be saved.
    const offerBlock = {
      name: 'offer',
      label: 'Offer',
      fields: [{ kind: 'text' as const, name: 'product', label: 'Product', required: true }, { kind: 'number' as const, name: 'price', label: 'Price' }],
      template: [{ id: 'cta', type: 'cta', variant: 'card', props: { headline: 'Nu: {{product}}', body: 'Voor maar € {{price}}', primaryLabel: 'Bekijk', primaryLink: null, secondaryLabel: '', secondaryLink: null } }]
    }
    await db.insert(tables.uploadedPlugins).values({
      name: 'offer-kit',
      version: '1.0.0',
      manifest: { format: 1, name: 'offer-kit', version: '1.0.0', description: 'Offer blocks', capabilities: [], routes: [], hooks: [], blocks: [offerBlock], adminPages: [] },
      code: 'export default { fetch() { return new Response("{}") } }'
    })
    await db.insert(tables.plugins).values({ name: 'offer-kit', enabled: true, settings: {} })
    setRuntimeBlocks([pluginBlockDefinition('offer-kit', offerBlock)])
    // An installed plugin package (decision 0044), switched on, on /afspraak too: the site build fetches its block's
    // component from the API and compiles it with the site (roadmap 15.3). Registered here so the page can be saved.
    const probe = JSON.parse(readFileSync(`${root}e2e/fixtures/dev-probe-0.0.1.shade-plugin.json`, 'utf8')) as Record<string, unknown>
    await db.insert(tables.pluginPackages).values({ name: 'dev-probe', version: '0.0.1', package: probe, signedBy: 'shade-tests-packages' })
    await db.insert(tables.plugins).values({ name: 'dev-probe', enabled: true, settings: {} })
    if (!getBlock(helloBlock.type)) registerBlock(helloBlock)
    const booking = await createEntry(ctx, 'pages', { data: { title: 'Afspraak maken', slug: 'afspraak', content: [
      { id: 'booking', type: 'appointments.booking', variant: 'card', props: { headline: 'Maak een afspraak', intro: '', days: '7', submitLabel: 'Boek', successMessage: 'Je afspraak staat vast.', consentLabel: '' } },
      { id: 'offer', type: 'offer-kit.offer', props: { product: 'Zeilcursus', price: 99 } },
      { id: 'probe', type: 'dev-probe.hello', props: { text: 'Hallo uit een pakket' } }
    ] } })
    await publishEntry(ctx, 'pages', booking.id, {})

    const content = [
      { id: 'hero', type: 'hero', variant: 'split', props: { eyebrow: 'SHADE', headline: 'Welkom bij Voorbeeld', subheadline: 'Alles op één plek.', image: picture, primaryLabel: 'Over ons', primaryLink: toAbout, secondaryLabel: '', secondaryLink: null } },
      { id: 'text', type: 'rich-text', variant: 'plain', props: { width: 'narrow', content: { type: 'doc', content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Ons verhaal' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'We bouwen ' }, { type: 'text', text: 'snelle', marks: [{ type: 'bold' }] }, { type: 'text', text: ' sites. ' }, { type: 'text', text: 'Lees meer', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }] }
      ] } } },
      { id: 'features', type: 'features', variant: 'cards', props: { headline: 'Wat we doen', intro: '', columns: '3', items: [
        { icon: 'i-lucide-anchor', title: 'Ontwerp', description: 'Mooi en snel.', link: null },
        { icon: null, title: 'Bouw', description: 'Statisch en veilig.', link: null },
        { icon: null, title: 'Beheer', description: 'Zelf aanpassen.', link: toAbout }
      ] } },
      { id: 'section', type: 'section', variant: 'default', props: { background: 'surface', backgroundImage: null, padding: 'md', width: 'container', anchor: 'werkwijze' }, children: [
        { id: 'columns', type: 'columns', variant: '2', props: { gap: 'md', verticalAlign: 'start', stackBelow: 'md', reverseWhenStacked: false }, children: [
          { id: 'col-a', type: 'column', variant: 'default', props: {}, children: [{ id: 'text-a', type: 'rich-text', variant: 'plain', props: { width: 'normal', content: text('Links') } }] },
          { id: 'col-b', type: 'column', variant: 'default', props: {}, children: [{ id: 'text-b', type: 'rich-text', variant: 'boxed', props: { width: 'normal', content: text('Rechts') } }] }
        ] }
      ] },
      { id: 'spacer', type: 'spacer', variant: 'divider', props: { size: 'md' } },
      { id: 'faq', type: 'faq', variant: 'accordion', props: { headline: 'Vragen', intro: '', structuredData: true, items: [{ question: 'Wat kost het?', answer: text('Dat hangt ervan af.') }] } },
      { id: 'pages-list', type: 'list', variant: 'cards', props: { source: 'collection:pages', parameters: { sort: 'title', limit: 10 }, columns: '3', empty: '' }, children: [
        { id: 'item-title', type: 'rich-text', variant: 'plain', props: { width: 'normal', content: text('placeholder') } },
        { id: 'item-cta', type: 'cta', variant: 'inline', props: { headline: { bind: 'title' }, body: '', primaryLabel: 'Lees', primaryLink: null, secondaryLabel: '', secondaryLink: null } }
      ] },
      { id: 'cta', type: 'cta', variant: 'banner', props: { headline: 'Klaar om te beginnen?', body: '', primaryLabel: 'Neem contact op', primaryLink: toAbout, secondaryLabel: '', secondaryLink: null } }
    ]
    const home = await createEntry(ctx, 'pages', { data: { title: 'Welkom', slug: '', content } })
    const homeEn = await saveEntry(ctx, 'pages', home.id, {
      data: { title: 'Welcome', content: { hero: { headline: 'Welcome to Example', primaryLabel: 'About us' }, faq: { headline: 'Questions' } } },
      baseVersionId: home.meta.latestVersionId,
      locale: 'en'
    })
    await publishEntry(ctx, 'pages', home.id, { versionId: homeEn.meta.latestVersionId! } as never)

    const notFound = await createEntry(ctx, 'pages', { data: { title: 'Niet gevonden', slug: '404', content: [
      { id: 'missing', type: 'rich-text', variant: 'plain', props: { width: 'narrow', content: text('Deze pagina is verhuisd of bestaat niet meer.') } }
    ] } })
    await publishEntry(ctx, 'pages', notFound.id, {})

    await createRedirect(ctx, { from: '/team', to: '/over-ons' })
    // A path with a non-ASCII character (redirects.md).
    await createRedirect(ctx, { from: '/café', to: '/over-ons' })
    // Hidden from search engines, so the cards (only indexable pages) leave it out.
    const searchPage = await createEntry(ctx, 'pages', { data: { title: 'Zoeken', slug: 'zoeken', seo: { noindex: true }, content: [
      { id: 'search', type: 'search', variant: 'default', props: { headline: 'Zoek op de site', placeholder: 'Waar ben je naar op zoek?' } },
      { id: 'page-cards', type: 'cards', variant: 'cards', props: {
        source: 'collection:pages',
        parameters: { sort: 'title', limit: 10, filterSeoNoindex: 'no' },
        show: [{ field: 'title', label: '' }, { field: 'slug', label: 'Adres' }],
        columns: '3',
        empty: ''
      } }
    ] } })
    await publishEntry(ctx, 'pages', searchPage.id, {})

    // Posts with their own pages (decision 0013): a template at /nieuws/<slug>, /en/news/<slug> in English.
    const postTemplate = await createEntry(ctx, 'pages', { data: { title: 'Bericht', slug: 'sjabloon-bericht', templateFor: 'posts', itemPath: 'nieuws', content: [
      { id: 'post-hero', type: 'hero', variant: 'centered', props: { eyebrow: 'Nieuws', headline: { bind: 'title' }, subheadline: { bind: 'excerpt' }, image: null, primaryLabel: '', primaryLink: null, secondaryLabel: '', secondaryLink: null } },
      { id: 'post-body', type: 'rich-text', variant: 'plain', props: { width: 'narrow', content: { bind: 'body' } } }
    ] } })
    await saveEntry(ctx, 'pages', postTemplate.id, { data: { itemPath: 'news' }, baseVersionId: postTemplate.meta.latestVersionId, locale: 'en' })
    await publishEntry(ctx, 'pages', postTemplate.id, {})
    const post = await createEntry(ctx, 'posts', { data: { title: 'Nieuw fietsenrek', slug: 'nieuw-fietsenrek', date: '2026-10-01', excerpt: 'De voorbeeld heeft een nieuw fietsenrek.', body: text('Vanaf maandag liggen er tien extra plekken.') } })
    await saveEntry(ctx, 'posts', post.id, { data: { title: 'New bike rack', slug: 'new-bike-rack', excerpt: 'The sky has a new rack.' }, baseVersionId: post.meta.latestVersionId, locale: 'en' })
    await publishEntry(ctx, 'posts', post.id, {})
    const news = await createEntry(ctx, 'pages', { data: { title: 'Nieuws', slug: 'nieuws', content: [
      // Always up to date (decision 0014): a server island loads the posts on each visit.
      { id: 'post-cards', type: 'cards', variant: 'cards', props: { source: 'collection:posts', parameters: { sort: '-date', limit: 10 }, live: true, show: [{ field: 'title', label: '' }, { field: 'date', label: '' }], columns: '3', empty: '' } },
      { id: 'price-list', type: 'download', variant: 'card', props: { file: { mediaId: priceList.id }, title: 'Prijslijst', description: 'Alle prijzen op een rij.', label: 'Download' } },
      // A data block inside a List's item template gets its own items (known issue 1.11).
      { id: 'outer-list', type: 'list', variant: 'cards', props: { source: 'collection:posts', parameters: { sort: '-date', limit: 1 }, columns: '1', empty: '' }, children: [
        { id: 'inner-cards', type: 'cards', variant: 'cards', props: { source: 'collection:pages', parameters: { sort: 'title', limit: 10, filterSeoNoindex: 'no' }, show: [{ field: 'title', label: '' }], columns: '3', empty: 'Geen kaarten' } }
      ] }
    ] } })
    await publishEntry(ctx, 'pages', news.id, {})

    const navigation = await saveEntry(ctx, 'navigation', '1', { data: { items: [{ label: 'Over ons', link: toAbout, children: [] }] }, baseVersionId: null })
    const items = navigation.data.items as { id: string }[]
    const navigationEn = await saveEntry(ctx, 'navigation', '1', { data: { items: [{ id: items[0]!.id, label: 'About us' }] }, baseVersionId: navigation.meta.latestVersionId, locale: 'en' })
    await publishEntry(ctx, 'navigation', '1', { versionId: navigationEn.meta.latestVersionId! } as never)
    const footer = await saveEntry(ctx, 'footer', '1', { data: { copyright: '© {year} Voorbeeld', columns: [], social: [{ platform: 'github', url: 'https://github.com/shadecms' }] }, baseVersionId: null })
    await publishEntry(ctx, 'footer', '1', { versionId: footer.meta.latestVersionId! } as never)

    // A form from the form builder on /aanmelden.
    const signUpForm = await createEntry(ctx, 'forms', { data: {
      title: 'Aanmelden open dag',
      fields: [{ label: 'Naam', type: 'text', required: true }, { label: 'Aantal personen', type: 'number', required: true }, { label: 'Dag', type: 'select', required: false, options: 'Zaterdag\nZondag' }],
      submitLabel: 'Aanmelden',
      successMessage: 'Je bent aangemeld.',
      notify: ''
    } })
    await publishEntry(ctx, 'forms', signUpForm.id, {})
    const signUpPage = await createEntry(ctx, 'pages', { data: { title: 'Aanmelden', slug: 'aanmelden', content: [
      { id: 'who', type: 'account', variant: 'bar', props: { signedIn: 'Hallo {name}.', signedOut: 'Heb je een account?', accountLabel: 'Mijn account', signInLabel: 'Inloggen' } },
      { id: 'signup', type: 'form', variant: 'card', props: { form: signUpForm.id, headline: 'Meld je aan', intro: '' } }
    ] } })
    await publishEntry(ctx, 'pages', signUpPage.id, {})

    // The shop: payments with a test key (Mollie is the local stand-in), two products, product pages at /winkel/<slug>,
    // the shop page, the cart and the order page.
    await updatePaymentSettings(ctx, { provider: 'mollie', mollieApiKey: `test_${'e2e'.repeat(10)}` })
    await db.insert(tables.plugins).values({ name: 'commerce', enabled: true, settings: { shippingCents: 495, reservationMinutes: 30, confirmationPath: 'bestelling', notify: '', shippingWeights: [{ fromGrams: 5000, cents: 300 }] } })
    const mug = await createEntry(ctx, 'commerce-products', { data: { title: 'Mok', slug: 'mok', description: text('Een stevige mok.'), variants: [{ sku: 'MOK', label: '', priceCents: 1250, trackStock: true }] } })
    await publishEntry(ctx, 'commerce-products', mug.id, {})
    const poster = await createEntry(ctx, 'commerce-products', { data: { title: 'Poster', slug: 'poster', variants: [{ sku: 'POS-S', label: 'Klein', priceCents: 1500 }, { sku: 'POS-L', label: 'Groot', priceCents: 2500, weightGrams: 2000 }] } })
    await publishEntry(ctx, 'commerce-products', poster.id, {})
    const productTemplate = await createEntry(ctx, 'pages', { data: { title: 'Product', slug: 'sjabloon-product', templateFor: 'commerce-products', itemPath: 'winkel', content: [
      { id: 'product-title', type: 'hero', variant: 'centered', props: { eyebrow: '', headline: { bind: 'title' }, subheadline: '', image: null, primaryLabel: '', primaryLink: null, secondaryLabel: '', secondaryLink: null } },
      { id: 'product-buy', type: 'commerce.add-to-cart', variant: 'default', props: { variants: { bind: 'variants' }, buttonLabel: 'In winkelwagen', addedText: 'Toegevoegd.' } }
    ] } })
    await publishEntry(ctx, 'pages', productTemplate.id, {})
    const shopPages = [
      { title: 'Winkel', slug: 'winkel', noindex: false, block: { id: 'products', type: 'commerce.product-grid', variant: 'cards', props: { source: 'commerce.products', parameters: { sort: 'price', limit: 12, category: null }, show: [{ field: 'title', label: '' }, { field: 'price', label: '' }], columns: '3', buttonLabel: 'In winkelwagen', viewLabel: 'Bekijken', empty: '' } } },
      { title: 'Winkelwagen', slug: 'winkelwagen', noindex: true, block: { id: 'cart', type: 'commerce.cart', variant: 'default', props: { headline: 'Je winkelwagen', emptyText: 'Je winkelwagen is leeg.', checkoutLabel: 'Afrekenen', termsLabel: 'Ik ga akkoord met de algemene voorwaarden.' } } },
      { title: 'Bestelling', slug: 'bestelling', noindex: true, block: { id: 'status', type: 'commerce.order-status', variant: 'default', props: { paidText: 'Bedankt, je bestelling is betaald.', pendingText: 'We wachten op je betaling…', failedText: 'De betaling is niet gelukt.' } } }
    ]
    for (const shopPage of shopPages) {
      const created = await createEntry(ctx, 'pages', { data: { title: shopPage.title, slug: shopPage.slug, seo: { noindex: shopPage.noindex }, content: [shopPage.block] } })
      await publishEntry(ctx, 'pages', created.id, {})
    }

    // Analytics on: the layout includes the counting script.
    await updateAnalyticsSettings(ctx, { enabled: true })

    // Visitor accounts on, with one confirmed visitor (a generated password, like the admin's).
    await updateVisitorAccountSettings(ctx, { enabled: true })
    const visitorPassword = randomBytes(12).toString('base64url')
    const visitorAuth = createVisitorAuth({ db, secret: appSecret, baseURL: apiUrl, siteOrigin: siteUrl, sendMail: async () => {} })
    await visitorAuth.api.signUpEmail({ body: { name: 'Ann de Vries', email: 'ann@voorbeeld.test', password: visitorPassword } })
    await db.update(tables.visitors).set({ emailVerified: true })

    mkdirSync(dirname(PREVIEW_FILE), { recursive: true })
    // Test-only data for the site tests: a generated admin login of this throwaway database, and the home page.
    writeFileSync(PREVIEW_FILE, JSON.stringify({
      api: apiUrl,
      preview: (await createThemePreviewLink(ctx, appSecret)).url,
      homeId: home.id,
      admin: { email: admin.email, password },
      visitor: { email: 'ann@voorbeeld.test', password: visitorPassword }
    }))

    const { raw } = await createApiToken({ ...ctx, actor: { id: admin.id, role: 'admin', name: admin.name } }, { name: 'Site build', scope: 'build' })
    // For trying a site image against this throwaway CMS by hand (e2e/.data is never committed).
    writeFileSync(`${root}e2e/.data/site-token`, raw)
    return raw
  } finally {
    await db.$client.end()
  }
}

async function waitFor(url: string, timeoutMs = 60_000): Promise<void> {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    try {
      if ((await fetch(url)).ok) return
    } catch {
      // Not up yet.
    }
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  throw new Error(`${url} did not come up`)
}

async function main(): Promise<void> {
  if (!existsSync(serverEntry)) throw new Error('The API is not built: run `pnpm --filter @shadecms/admin build && pnpm --filter @shadecms/api build` first')
  const databaseUrl = await prepareDatabase(process.env.E2E_DATABASE_URL ?? process.env.SHADE_TEST_DATABASE_URL ?? 'postgres://shade:shade@localhost:5432/shade')
  rmSync(uploads, { recursive: true, force: true })
  const token = await seed(databaseUrl)
  await startFakeMollie(molliePort)

  const startApi = (overrides: NodeJS.ProcessEnv = {}) => {
    const child = spawn(process.execPath, [serverEntry], { cwd: `${root}apps/api`, stdio: 'inherit', env: { ...apiEnv, ...overrides } })
    children.push(child)
    return child
  }
  const apiEnv: NodeJS.ProcessEnv = {
    ...process.env,
    SHADE_API_ROLE: 'all',
    HOST: '127.0.0.1',
    PORT: apiPort,
    MIGRATIONS_DIR: `${root}shade/platform/db/migrations`,
    PUBLIC_URL: apiUrl,
    DATABASE_URL: databaseUrl,
    APP_SECRET: appSecret,
    STORAGE_DRIVER: 'local',
    STORAGE_LOCAL_ROOT: uploads,
    MIGRATE_ON_START: 'true',
    PLUGINS_DIR: `${root}shade/plugins`,
    // The test-consent plugin: a consent category, so the site shows its consent banner.
    SHADE_TEST_PLUGINS: 'true',
    // The dev-probe package's signature, and where it unpacks.
    SHADE_TRUSTED_PLUGIN_KEYS: PACKAGE_TEST_KEY,
    PLUGIN_PACKAGES_DIR: `${root}e2e/.data/site-plugin-packages`,
    // The site may post forms to the visitor routes (CORS).
    SITE_URL: siteUrl,
    MOLLIE_API_URL: `http://localhost:${molliePort}/v2`
  }
  startApi()
  await waitFor(`${apiUrl}/health`)
  // Plugin tables exist once the API has migrated them: the mug's stock goes in now.
  const db = createDb(databaseUrl, { max: 1 })
  await db.$client.unsafe(`insert into commerce_stock (sku, on_hand, reserved) values ('MOK', 5, 0)`)
  await db.$client.end()

  const siteEnv = { ...process.env, SHADE_API_URL: apiUrl, SHADE_API_TOKEN: token, SITE_URL: siteUrl, SHADE_MEDIA_BASE_URL: `${apiUrl}/uploads` }
  const build = spawnSync('pnpm', ['--filter', '@shadecms/site', 'build'], { cwd: root, stdio: 'inherit', env: siteEnv, shell: true })
  if (build.status !== 0) throw new Error('The site build failed')
  // The Docker images of the site, for caddy.spec.ts (CI; locally with SITE_IMAGES=1).
  if (process.env.SITE_IMAGES === '1') {
    await startSiteImages({ root, startApi, token, waitFor })
  }

  const preview = spawn('pnpm', ['--filter', '@shadecms/site', 'exec', 'astro', 'preview', '--port', sitePort, '--host', '127.0.0.1'], { cwd: root, stdio: 'inherit', env: siteEnv, shell: true })
  children.push(preview)
  preview.on('exit', code => process.exit(code ?? 0))
}

main().catch((error: unknown) => {
  console.error(error)
  stop()
  process.exit(1)
})
