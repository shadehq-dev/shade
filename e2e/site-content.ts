/**
 * The site tests' core content (site-server.ts), also the content of the workspace's migration check
 * (shade-workspace: scripts/migration-check): an admin, the site's settings in Dutch and English, an image, a price list,
 * two forms, email set up, a server package, user accounts with a visitor, and the plugins given installed and on. The
 * plugins' own content (`e2e/site-seed.ts`, plugins.ts) goes in once the API has loaded them.
 */
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  createApiToken,
  createLocalFiles,
  createPreviewTokens,
  createVault,
  updateEmailSettings,
  createUserAuth,
  signUpUser,
  updateUserAccountSettings,
  createTeamMember,
  publishEntry,
  createEntry,
  registerCollectionActions,
  SYSTEM_ACTOR_ID,
  updateMedia,
  updateSettings,
  uploadMedia,
  log,
  trace,
  type ServiceContext
} from '@shadestack/core/services'
import { builtinCollections, registerCollections } from '@shadestack/core/collections'
import { createDb, type Database } from '@shadestack/core/db'
import * as tables from '@shadestack/core/tables'
import { installE2ePlugins, type E2ePlugin } from './plugins.ts'

const root = fileURLToPath(new URL('..', import.meta.url))

/** Where the instance runs: its addresses, the API's secret and its uploads. */
export interface SiteInstance {
  apiUrl: string
  siteUrl: string
  appSecret: string
  uploads: string
}

/** What the seed made that the tests sign in with or build with. */
export interface SiteContent {
  /** A build token for the site. */
  token: string
  admin: { email: string, password: string }
  visitor: { email: string, password: string }
}

/** The context the seeds run in: an admin, the site's uploads, and the API's own vault. */
export function siteSeedContext(db: Database, instance: SiteInstance): ServiceContext {
  return {
    db,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Site test' },
    via: 'cli',
    files: createLocalFiles({ root: instance.uploads, publicBaseUrl: `${instance.apiUrl}/uploads` }),
    rebuild: { request: () => {}, flush: async () => {} },
    log,
    trace,
    // The API's own vault, so the email settings and plugins' secret settings it reads are the ones sealed here.
    vault: createVault(instance.appSecret, 'shade:plugin-settings'),
    // And its preview tokens, so a plugin's seed makes preview links the API accepts.
    previews: createPreviewTokens(instance.appSecret)
  }
}

/** Seeds the content; what to sign in and build with. */
export async function seedSiteContent(databaseUrl: string, plugins: readonly E2ePlugin[], instance: SiteInstance): Promise<SiteContent> {
  const { apiUrl, siteUrl, appSecret } = instance
  // The built-in content model; the installed plugins' collections join it once the API made their tables.
  registerCollections(builtinCollections)
  registerCollectionActions(builtinCollections)
  const db = createDb(databaseUrl, { max: 1 })
  const ctx = siteSeedContext(db, instance)
  try {
    const password = randomBytes(18).toString('base64url')
    const admin = await createTeamMember(ctx, { email: 'site@shade.test', name: 'Site Admin', role: 'admin', password })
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
    // A price list (a document in the media library).
    await uploadMedia(ctx, { filename: 'prijslijst.pdf', data: new Uint8Array(readFileSync(`${root}e2e/fixtures/prijslijst.pdf`)) })

    // A contact form from the form builder (decision 0010): email set up (to a host that does not exist: submissions
    // are kept, the notification waits for a retry); the website plugin puts it on the about page.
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
    // A trusted plugin's server package (decision 0007), switched on: the site build fetches its site part from the
    // API and compiles it with the site (roadmap 15.3).
    const probe = JSON.parse(readFileSync(`${root}e2e/fixtures/dev-probe-0.0.1.shade-plugin.json`, 'utf8')) as Record<string, unknown>
    await db.insert(tables.pluginPackages).values({ name: 'dev-probe', version: '0.0.1', package: probe, signedBy: 'shade-tests-packages' })
    await db.insert(tables.plugins).values({ name: 'dev-probe', enabled: true, settings: {} })
    // Core's test-consent fixture (one consent category, so the site shows its banner) and a plugin repository's own
    // package (SHADE_E2E_PLUGINS), installed and switched on; their content is seeded once the API runs (plugins.ts).
    await installE2ePlugins(db, plugins, { enabled: true })
    // A form from the form builder, for the website's /aanmelden.
    const signUpForm = await createEntry(ctx, 'forms', { data: {
      title: 'Aanmelden open dag',
      fields: [{ label: 'Naam', type: 'text', required: true }, { label: 'Aantal personen', type: 'number', required: true }, { label: 'Dag', type: 'select', required: false, options: 'Zaterdag\nZondag' }],
      submitLabel: 'Aanmelden',
      successMessage: 'Je bent aangemeld.',
      notify: ''
    } })
    await publishEntry(ctx, 'forms', signUpForm.id, {})
    // User accounts on, with one confirmed visitor (a generated password, like the admin's).
    await updateUserAccountSettings(ctx, { enabled: true })
    const visitorPassword = randomBytes(12).toString('base64url')
    const userAuth = await createUserAuth({ db, secret: appSecret, baseURL: apiUrl, siteOrigin: async () => siteUrl, sendMail: async () => {} })
    await signUpUser(userAuth, { name: 'Ann de Vries', email: 'ann@voorbeeld.test', password: visitorPassword }, new Headers(), siteUrl)
    await db.update(tables.userLogins).set({ emailVerified: true })

    const { raw } = await createApiToken({ ...ctx, actor: { id: admin.id, role: 'admin', name: admin.name } }, { name: 'Site build', kind: 'build' })
    return { token: raw, admin: { email: admin.email, password }, visitor: { email: 'ann@voorbeeld.test', password: visitorPassword } }
  } finally {
    await db.$client.end()
  }
}
