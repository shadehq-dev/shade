/**
 * The site tests' core content (site-server.ts), also the content of the workspace's migration check
 * (shade-workspace: scripts/migration-check): an admin, the site's settings in Dutch and English, an image, a price list,
 * email set up, a server package, accounts with a visitor, and the modules given installed and on. The
 * modules' own content (`e2e/site-seed.ts`, modules.ts) goes in once the API has loaded them.
 */
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createApiToken, createFrontend, createLocalFiles, createPreviewTokens, createVault, updateEmailSettings, createAccountAuth, signUpAccount, updateAccountSettings, createTeamMember, registerServicePortsFor, SYSTEM_ACTOR_ID, updateMedia, updateSettings, uploadMedia, log, trace, type ServiceContext } from '@shadestack/core/services'
import { registerCollectionActions, registerCollections } from '@shadestack/core/testing'
import { builtinCollections } from '@shadestack/core/collections'
import { createDb, type Database } from '@shadestack/core/db'
import * as tables from '@shadestack/core/testing'
import { fromTransport, type ModulePackageTransport } from '../shade/module-sdk/tools/package.ts'
import { installE2eModules, type E2eModule } from './modules.ts'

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

/** The context the seeds run in: an admin, the site's uploads, and the API's own vault. RS10f: the service ports are registered with the kernel for the context, not fields of it. */
export function siteSeedContext(db: Database, instance: SiteInstance): ServiceContext {
  return registerServicePortsFor({
    db,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Site test' },
    via: 'cli',
    log,
    trace,
    // The API's own vault, so the email settings and modules' secret settings it reads are the ones sealed here.
    vault: createVault(instance.appSecret, 'shade:plugin-settings')
  }, {
    files: createLocalFiles({ root: instance.uploads, publicBaseUrl: `${instance.apiUrl}/uploads` }),
    rebuild: { request: () => {}, flush: async () => {} },
    // And its preview tokens, so a module's seed makes preview links the API accepts.
    previews: createPreviewTokens(instance.appSecret)
  })
}

/** Seeds the content; what to sign in and build with. */
export async function seedSiteContent(databaseUrl: string, modules: readonly E2eModule[], instance: SiteInstance): Promise<SiteContent> {
  const { apiUrl, siteUrl, appSecret } = instance
  // Core has no built-in collection; the installed modules' collections join once the API made their tables.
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
    // The site as a frontend with a preview route: the admin's Preview links, and the site tests', open its
    // /preview with a signed token, as a release's or a theme draft's does.
    await createFrontend(ctx, { name: 'Voorbeeld', address: siteUrl, previewPath: '/preview' })
    // A price list (a document in the media library).
    await uploadMedia(ctx, { filename: 'prijslijst.pdf', data: new Uint8Array(readFileSync(`${root}e2e/fixtures/prijslijst.pdf`)) })

    // Email set up (to a host that does not exist: what a module sends waits for a retry). The modules' own seeds
    // (modules.ts) make what the site shows of them.
    await updateEmailSettings(ctx, { driver: 'smtp', fromName: 'Voorbeeld', fromAddress: 'site@voorbeeld.test', smtp: { host: 'smtp.mail.invalid', port: 587, secure: false, username: '' } })
    // A trusted module's server package (decision 0011), switched on: the site build fetches its site part from the
    // API and compiles it with the site (roadmap 15.3).
    const transport = JSON.parse(readFileSync(`${root}e2e/fixtures/dev-probe-0.0.1.shade-module.json`, 'utf8')) as ModulePackageTransport
    const { manifest, files } = fromTransport(transport)
    for (const ref of manifest.files) {
      const content = files.get(ref.path)!
      await db.insert(tables.modulePackageFiles).values({ hash: ref.hash, content, size: content.length }).onConflictDoNothing()
    }
    await db.insert(tables.modulePackages).values({ name: 'dev-probe', version: '0.0.1', package: manifest as unknown as Record<string, unknown>, signedBy: 'shade-tests-packages' })
    await db.insert(tables.modules).values({ name: 'dev-probe', enabled: true, settings: {} })
    // Core's test-consent fixture (one consent category, so the site shows its banner) and a module repository's own
    // package (SHADE_E2E_MODULES), installed and switched on; their content is seeded once the API runs (modules.ts).
    await installE2eModules(db, modules, { enabled: true })
    // Accounts on, with one confirmed visitor (a generated password, like the admin's).
    await updateAccountSettings(ctx, { enabled: true })
    const visitorPassword = randomBytes(12).toString('base64url')
    const accountAuth = await createAccountAuth({ db, secret: appSecret, baseURL: apiUrl, siteOrigin: async () => siteUrl, sendMail: async () => {} })
    await signUpAccount(accountAuth, { name: 'Ann de Vries', email: 'ann@voorbeeld.test', password: visitorPassword }, new Headers(), siteUrl)
    await db.update(tables.accountLogins).set({ emailVerified: true })

    const { raw } = await createApiToken({ ...ctx, actor: { id: admin.id, role: 'admin', name: admin.name } }, { name: 'Site build', kind: 'build' })
    return { token: raw, admin: { email: admin.email, password }, visitor: { email: 'ann@voorbeeld.test', password: visitorPassword } }
  } finally {
    await db.$client.end()
  }
}
