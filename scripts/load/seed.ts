// A bigger client's instance for measuring (`pnpm perf`; README.md): the website, payments, commerce and appointments
// packages on a throwaway database of the test Postgres, with content in bulk. `scale` 1 is the full size below; 0.1 a
// tenth of it, so a measurement can say what grows with the data.
//
// - 10,000 posts (9,000 published, each with an image and two languages) and 1,000 products with two variants each;
// - 500 images and about 20,000 public addresses (followed once the content is in);
// - 50 accounts with consent and orders, and 5 mailing lists of 2,000 contacts;
// - 100,000 events, 20,000 audit rows, and 20,000 webhook and 20,000 channel deliveries;
// - the search index built.
//
// Run from the SHADE workspace in a Linux container (`node scripts/load/linux.mjs scripts/load/seed.ts`): the plugins
// are packaged and installed as an instance has them, as the browser tests' site run does (e2e/plugins.ts), and the
// content goes in through SQL, since publishing 10,000 entries through the services takes an hour. Nothing here is
// for a client's instance: it makes a database and fills it.
import { randomBytes } from 'node:crypto'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createDb } from '../../shade/exports/db.ts'
import { asTestRole, copyOfTemplate } from '../../shade/kernel/db/testing.ts'
import { createAccountAuth, createEntry, publishEntry, signUpAccount, updateEmailSettings } from '../../shade/exports/core.ts'
import { followPublicPaths, resetPermissions } from '../../shade/exports/testing.ts'
import { rebuildPage } from '../../shade/features/search/server/indexer.ts'
import { PACKAGE_TEST_KEY } from '../../e2e/fixtures/trusted-keys.ts'
import { packE2ePlugins, registerE2ePlugins, seedE2ePluginSites, type E2ePlugin } from '../../e2e/plugins.ts'
import { seedSiteContent, siteSeedContext, type SiteInstance } from '../../e2e/site-content.ts'
import { PREVIEW_FILE } from '../../e2e/site-paths.ts'
import { spawn, type ChildProcess } from 'node:child_process'

/** The folders of the packages the instance has, in the order they are installed (commerce needs payments). */
export const PLUGIN_FOLDERS = ['website', 'payments', 'commerce', 'appointments'].map(name => `/work/plugins/${name}`)
/** Fixture plugins that keep files and kv, so the measurement of their quotas has a plugin that has them. */
export const FIXTURE_PLUGINS = ['files-probe', 'queue-probe'].map(name => `/work/shade/shade/test/testing/fixtures/plugins/${name}`)
const SHADE = '/work/shade/'
const UPLOADS = '/work/uploads'

export interface InstanceInfo {
  name: string
  scale: number
  databaseUrl: string
  /** The API's secret, key for the packages' signatures and port, so a process started on the database loads it. */
  appSecret: string
  trustedKey: string
  apiUrl: string
  token: string
  admin: { email: string, password: string }
  visitor: { email: string, password: string }
  /** What the measurements ask for. */
  sample: { postId: string, postSlug: string, productId: string, productSlug: string, mediaId: string, draftIds: string[], addresses: string[] }
  counts: Record<string, number>
}

/** Raw SQL on the database's client (the container installs SHADE's core only). */
export function sqlOn(db: ReturnType<typeof createDb>) {
  const client = db.$client as unknown as { unsafe: (query: string) => Promise<Record<string, string>[]> }
  return (text: string) => client.unsafe(text)
}

/**
 * The environment of an API process on this instance (the browser tests' site run's, e2e/site-server.ts). It runs as
 * `as`: the running role, as a deployment does, or the owner, for a baseline measured without the running role.
 */
export function apiEnvironment(info: InstanceInfo, port: number, role: string, extra: NodeJS.ProcessEnv = {}, as: 'app' | 'owner' = 'app'): NodeJS.ProcessEnv {
  return {
    ...process.env,
    SHADE_API_ROLE: role,
    HOST: '127.0.0.1',
    PORT: String(port),
    MIGRATIONS_DIR: `${SHADE}shade/kernel/db/migrations`,
    SHADE_API_URL: info.apiUrl,
    // As a deployment runs: the running role for the app, the owner for the migrations (decision 0007 point 9).
    DATABASE_URL: as === 'app' ? asTestRole(info.databaseUrl, 'app') : info.databaseUrl,
    DATABASE_OWNER_URL: info.databaseUrl,
    REDIS_URL: process.env.SHADE_TEST_REDIS_URL,
    REDIS_PREFIX: `perf-${info.name}:`,
    APP_SECRET: info.appSecret,
    STORAGE_DRIVER: 'local',
    STORAGE_LOCAL_ROOT: UPLOADS,
    MIGRATE_ON_START: 'true',
    SHADE_TRUSTED_PLUGIN_KEYS: [PACKAGE_TEST_KEY, info.trustedKey].join(','),
    PLUGIN_PACKAGES_DIR: '/work/plugin-packages',
    NODE_ENV: 'production',
    ...extra
  }
}

/** Starts the built API on the instance; resolves once `/health` answers. */
export async function startApi(info: InstanceInfo, port: number, role: string, extra: NodeJS.ProcessEnv = {}, as: 'app' | 'owner' = 'app'): Promise<{ child: ChildProcess, readyMs: number }> {
  const started = performance.now()
  const child = spawn(process.execPath, [`${SHADE}apps/api/dist/server.mjs`], { cwd: `${SHADE}apps/api`, stdio: ['ignore', 'ignore', 'inherit'], env: apiEnvironment(info, port, role, extra, as) })
  const until = Date.now() + 90_000
  while (Date.now() < until) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) return { child, readyMs: Math.round(performance.now() - started) }
    } catch {
      // Not up yet.
    }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  child.kill('SIGKILL')
  throw new Error(`The API on port ${port} did not come up`)
}

const sentences = 'Dit is een zin over de werkplaats en wat we er deze week hebben gedaan. '
/** A rich text of `n` sentences. */
const body = (n: number) => JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: sentences.repeat(n) }] }] }).replace(/'/g, '\'\'')

/** The instance's name for a scale: `full`, or `x0.1` without the dot. */
export const instanceName = (scale: number): string => (scale === 1 ? 'full' : `x${String(scale).replace('.', '')}`)

/** Makes the database, installs the packages, and fills it at `scale`. */
export async function seedInstance(name: string, scale: number): Promise<InstanceInfo> {
  const at = (full: number) => Math.max(2, Math.round(full * scale))
  const POSTS = at(10_000)
  const PRODUCTS = at(1_000)
  const IMAGES = at(500)
  const ACCOUNTS = at(50)
  const CONTACTS = at(2_000)
  const EVENTS = at(100_000)
  const AUDIT = at(20_000)
  const DELIVERIES = at(20_000)

  const server = process.env.SHADE_TEST_DATABASE_URL!
  const slot = Number(process.env.SHADE_TEST_SLOT ?? 9)
  rmSync(UPLOADS, { recursive: true, force: true })
  mkdirSync(UPLOADS, { recursive: true })
  mkdirSync('/work/shade/e2e/.data', { recursive: true })
  const apiUrl = 'http://127.0.0.1:4341'
  const siteUrl = 'http://127.0.0.1:4322'
  const appSecret = randomBytes(48).toString('base64')
  const databaseUrl = await copyOfTemplate(server, `shade_perf_${name}_s${slot}`, slot)
  process.env.SHADE_E2E_PLUGINS = [...PLUGIN_FOLDERS, ...FIXTURE_PLUGINS].join(',')
  const { plugins, trustedKey } = await packE2ePlugins()
  const instance: SiteInstance = { apiUrl, siteUrl, appSecret, uploads: UPLOADS }
  const content = await seedSiteContent(databaseUrl, plugins, instance)
  writeFileSync(PREVIEW_FILE, JSON.stringify({ api: apiUrl, admin: content.admin, visitor: content.visitor }))
  const info = { name, scale, databaseUrl, appSecret, trustedKey: trustedKey!, apiUrl, token: content.token, admin: content.admin, visitor: content.visitor } as InstanceInfo

  // The packages' tables are made when the API loads them; their small seeds come after.
  const first = await startApi(info, 4341, 'all')
  first.child.kill('SIGTERM')
  await new Promise(resolve => first.child.once('exit', resolve))
  resetPermissions()
  await registerE2ePlugins(plugins)
  const db = createDb(databaseUrl, { max: 4 })
  const raw = sqlOn(db)
  const ctx = siteSeedContext(db, instance)
  try {
    await seedE2ePluginSites(ctx, plugins)
    await updateEmailSettings(ctx, { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'site@voorbeeld.test', smtp: { host: 'smtp.mail.invalid', port: 587, secure: false, username: '' } })
    // The addresses of the instance's own seed, for the posts' template page.
    await followPublicPaths(ctx)
    const mediaSql = `insert into media (id, filename, storage_key, mime, size, width, height, alt, created_at)
      select gen_random_uuid(), 'foto-' || n || '.png', 'perf/foto-' || n || '.png', 'image/png', 12000, 800, 600, 'Foto ' || n, now() - (n || ' minutes')::interval from generate_series(1, ${IMAGES}) n`
    await raw(mediaSql)

    // Posts: one version each (a published post has its published version), English as the second language.
    await raw(`create temp table pp as select n, gen_random_uuid() as id, gen_random_uuid() as vid, (select id from media where filename = 'foto-' || (n % ${IMAGES} + 1) || '.png') as image from generate_series(1, ${POSTS}) n`)
    await raw(`insert into website_posts (id, title, slug, date, excerpt, image_id, body, status, created_at, updated_at)
      select id, 'Bericht ' || n, 'bericht-' || n, date '2026-01-01' + (n % 300), 'Samenvatting van bericht ' || n || ' over de werkplaats', image, '${body(20)}'::jsonb, 'draft', now() - (n || ' minutes')::interval, now() - (n || ' minutes')::interval from pp`)
    await raw(`insert into website_posts_versions (id, parent_id, title, slug, date, excerpt, image_id, body)
      select vid, p.id, p.title, p.slug, p.date, p.excerpt, p.image_id, p.body from pp join website_posts p on p.id = pp.id`)
    await raw(`insert into website_posts_locales (parent_id, locale, title, slug, excerpt, body)
      select id, 'en', 'Post ' || n, 'post-' || n, 'Summary of post ' || n, '${body(20)}'::jsonb from pp`)
    await raw(`insert into website_posts_versions_locales (parent_id, locale, title, slug, excerpt, body)
      select vid, 'en', 'Post ' || n, 'post-' || n, 'Summary of post ' || n, '${body(20)}'::jsonb from pp`)
    // Nine in ten published; the rest stay drafts (the publish measurements use them).
    await raw(`update website_posts p set latest_version_id = pp.vid, published_version_id = case when pp.n % 10 = 0 then null else pp.vid end,
      status = case when pp.n % 10 = 0 then 'draft' else 'published' end::${(await raw(`select udt_name from information_schema.columns where table_name = 'website_posts' and column_name = 'status'`))[0]!.udt_name},
      published_at = case when pp.n % 10 = 0 then null else now() end from pp where pp.id = p.id`)

    // Products with two variants and stock, in thirty categories (made through the service: a few).
    const categories: string[] = []
    for (let n = 1; n <= 30; n++) {
      const category = await createEntry(ctx, 'commerce-categories', { data: { title: `Categorie ${n}`, slug: `categorie-${n}` } })
      await publishEntry(ctx, 'commerce-categories', category.id, {})
      categories.push(category.id)
    }
    await raw(`create temp table cc (r int, id uuid)`)
    await raw(`insert into cc values ${categories.map((id, r) => `(${r}, '${id}')`).join(',')}`)
    await raw(`create temp table pr as select n, gen_random_uuid() as id, gen_random_uuid() as vid, (select id from cc where r = n % 30) as category from generate_series(1, ${PRODUCTS}) n`)
    await raw(`insert into commerce_products (id, title, slug, description, category_id, status, created_at, updated_at, vat_category)
      select id, 'Product ' || n, 'product-' || n, '${body(3)}'::jsonb, category, 'draft', now(), now(), 'standard' from pr`)
    await raw(`insert into commerce_products_versions (id, parent_id, title, slug, description, category_id, vat_category)
      select vid, p.id, p.title, p.slug, p.description, p.category_id, 'standard' from pr join commerce_products p on p.id = pr.id`)
    await raw(`insert into commerce_products_locales (parent_id, locale, title, slug, description) select id, 'en', 'Product ' || n, 'product-' || n, '${body(3)}'::jsonb from pr`)
    await raw(`insert into commerce_products_versions_locales (parent_id, locale, title, slug, description) select vid, 'en', 'Product ' || n, 'product-' || n, '${body(3)}'::jsonb from pr`)
    await raw(`insert into commerce_products_variants (position, parent_id, sku, label, price_cents, track_stock, weight_grams) select v, id, 'P' || n || '-' || v, 'Variant ' || v, 1000 + n % 90 * 25, true, 300 from pr, generate_series(0, 1) v`)
    await raw(`insert into commerce_products_versions_variants (position, parent_id, sku, label, price_cents, track_stock, weight_grams) select v, vid, 'P' || n || '-' || v, 'Variant ' || v, 1000 + n % 90 * 25, true, 300 from pr, generate_series(0, 1) v`)
    await raw(`insert into commerce_stock (sku, on_hand) select 'P' || n || '-' || v, 50 from pr, generate_series(0, 1) v`)
    const productStatus = (await raw(`select udt_name from information_schema.columns where table_name = 'commerce_products' and column_name = 'status'`))[0]!.udt_name
    await raw(`update commerce_products p set latest_version_id = pr.vid, published_version_id = pr.vid, status = 'published'::${productStatus}, published_at = now() from pr where pr.id = p.id`)

    // Accounts (through sign-up, as a visitor makes one), their contacts with consent and orders.
    const accountAuth = await createAccountAuth({ db, secret: appSecret, baseURL: apiUrl, siteOrigin: async () => siteUrl, sendMail: async () => {} })
    for (let n = 1; n <= ACCOUNTS; n++) await signUpAccount(accountAuth, { name: `Klant ${n}`, email: `klant-${n}@voorbeeld.test`, password: randomBytes(12).toString('base64url') }, new Headers(), siteUrl)
    await raw(`update account_logins set email_verified = true`)
    await raw(`insert into contacts (email, confirmed_at, language, account_id) select email, now(), 'nl', id from accounts where email like 'klant-%'`)
    await raw(`insert into consent_configurations (id, hash, categories, shade_version, live_from) values ('00000000-0000-4000-8000-000000000001', 'perf', '[]', '0.1.0', now() - interval '1 day') on conflict do nothing`)
    await raw(`insert into consent_receipts (receipt_id, configuration_id, choices, account_id) select gen_random_uuid(), '00000000-0000-4000-8000-000000000001', '{"analytics": false}', id from accounts where email like 'klant-%'`)
    const orderStatus = (await raw(`select udt_name from information_schema.columns where table_name = 'commerce_orders' and column_name = 'status'`))[0]!.udt_name
    await raw(`create temp table oo as select gen_random_uuid() as id, c.id as contact, k, c.email from contacts c, generate_series(1, 5) k where c.email like 'klant-%'`)
    await raw(`insert into commerce_orders (id, number, status, name, shipping_address, currency, subtotal_cents, total_cents, contact_id, created_at, paid_at, expires_at)
      select id, 'PERF-' || row_number() over (), 'paid'::${orderStatus}, 'Klant ' || email, jsonb_build_object('email', email, 'name', 'Klant', 'street', 'Voorbeeldstraat 1', 'city', 'Utrecht'), 'EUR', 2500, 2500, contact, now() - (k || ' days')::interval, now() - (k || ' days')::interval, now() + interval '1 day' from oo`)
    await raw(`insert into commerce_order_lines (order_id, position, sku, title, unit_cents, quantity, total_cents) select id, 0, 'P1-0', 'Product 1', 2500, 1, 2500 from oo`)

    // Five mailing lists of CONTACTS subscribers each (confirmed).
    await raw(`insert into contacts (email, confirmed_at, language) select 'lijst-' || n || '@voorbeeld.test', now(), 'nl' from generate_series(1, ${CONTACTS * 5}) n`)
    await raw(`insert into mailing_list_subscriptions (plugin, list, contact_id, status, consent_text, source, requested_at, confirmed_at, unsubscribe_token)
      select 'commerce', 'nieuws-' || ((n - 1) / ${CONTACTS} + 1), c.id, 'confirmed', 'Ja, stuur mij het nieuws', 'form', now(), now(), md5(c.email) || md5(c.id::text)
      from (select id, email, row_number() over (order by split_part(split_part(email, '@', 1), '-', 2)::int) n from contacts where email like 'lijst-%') c`)

    // Events over the last 28 days (the default period is 7), audit rows over 800 days (730), deliveries over 45 (30).
    await raw(`insert into events (name, source, subject_type, subject_id, at, data)
      select case n % 3 when 0 then 'entries.entry.saved' when 1 then 'entries.entry.published' else 'media.file.uploaded' end, 'entries', 'website-posts', (n % ${POSTS} + 1)::text,
        now() - (n % 28 * 86400 + n % 86400 || ' seconds')::interval, jsonb_build_object('title', 'Bericht ' || n, 'change', 'update', 'collection', 'website-posts') from generate_series(1, ${EVENTS}) n`)
    await raw(`insert into audit_log (action, target_type, target_id, summary, via, created_at, actor_name)
      select 'entries.update', 'entry', (n % ${POSTS})::text, 'Updated Bericht ' || n, 'admin', now() - (n % 800 || ' days')::interval - (n % 86400 || ' seconds')::interval, 'Site Admin' from generate_series(1, ${AUDIT}) n`)
    const [endpoint] = await raw(`insert into webhook_endpoints (url, events, secret_sealed, enabled) values ('https://hooks.voorbeeld.test/in', '["entries.entry.published"]', 'x', true) returning id`)
    await raw(`insert into webhook_deliveries (endpoint_id, plugin, event, payload, status, attempts, response_status, created_at, at)
      select '${endpoint!.id}', 'core', 'entries.entry.published', '{"id": 1}', 'delivered', 1, 200, now() - (n % 45 || ' days')::interval, now() - (n % 45 || ' days')::interval from generate_series(1, ${DELIVERIES}) n`)
    const [channel] = await raw(`insert into channels (name, transport, target, kinds, secret_sealed, enabled) values ('Voorbeeld', 'webhook', '{"url": "https://hooks.voorbeeld.test/c"}', '[]', 'x', true) returning id`)
    await raw(`insert into channel_deliveries (channel_id, plugin, kind, message, status, attempts, response_status, created_at, at)
      select '${channel!.id}', 'core', 'order', '{"text": "Nieuwe bestelling"}', 'delivered', 1, 200, now() - (n % 45 || ' days')::interval, now() - (n % 45 || ' days')::interval from generate_series(1, ${DELIVERIES}) n`)

    // Every post's and product's address, then the search index of every collection.
    await followPublicPaths(ctx)
    for (const collection of ['website-posts', 'commerce-products', 'website-pages']) {
      let after: string | null = null
      do after = await rebuildPage(ctx, collection, after)
      while (after)
    }
    await raw('analyze')

    const one = (rows: Record<string, string>[]) => rows[0]!
    const post = one(await raw(`select id, slug from website_posts where slug = 'bericht-1'`))
    const product = one(await raw(`select id, slug from commerce_products where slug = 'product-1'`))
    const draftIds = (await raw(`select id from website_posts where status = 'draft' and slug like 'bericht-%' order by slug limit 40`)).map(row => row.id!)
    const addresses = (await raw(`select path from public_paths where path like '/berichten/%' order by path limit 10`)).map(row => row.path!)
    const counts: Record<string, number> = {}
    for (const table of ['website_posts', 'commerce_products', 'media', 'public_paths', 'accounts', 'commerce_orders', 'contacts', 'mailing_list_subscriptions', 'events', 'audit_log', 'webhook_deliveries', 'channel_deliveries', 'search_documents']) {
      counts[table] = Number(one(await raw(`select count(*) as n from ${table}`)).n)
    }
    info.sample = { postId: post.id!, postSlug: post.slug!, productId: product.id!, productSlug: product.slug!, mediaId: one(await raw(`select id from media where filename = 'foto-1.png'`)).id!, draftIds, addresses }
    // A seed that left a table empty measured nothing: fail, so the run can't pass on empty tables.
    const empty = Object.entries(counts).filter(([, count]) => count === 0).map(([table]) => table)
    if (empty.length) throw new Error(`The seed left these tables empty: ${empty.join(', ')}`)
    info.counts = counts
    writeFileSync(`/cache/instance-${name}.json`, JSON.stringify(info))
    return info
  } finally {
    await db.$client.end()
  }
}

export type { E2ePlugin }

if (import.meta.url === `file://${process.argv[1]}`) {
  const scale = Number(process.env.SCALE ?? 1)
  const info = await seedInstance(instanceName(scale), scale)
  console.log(JSON.stringify({ ...info, token: '(kept)', admin: { email: info.admin.email }, visitor: { email: info.visitor.email }, appSecret: '(kept)' }, null, 2))
  process.exit(0)
}
