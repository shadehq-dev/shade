// The browser tests a branch needs (AGENTS.md, "Which browser tests"):
//
//   pnpm test:e2e:affected [--base <git ref>] [--dry] [--targeted]   → against origin/main; --dry only prints the choice
//
// It reads the files the branch changed (committed since the base, uncommitted and untracked) and picks one of three:
// no browser tests (docs, unit tests, scripts the browser tests don't use), the specs of the features it touched, or
// the full suite. Whatever it can't place runs the full suite, so a change is never let through by an unknown path.
// The full suite always runs for what every spec stands on: the kernel, signing in (team, accounts), the API's routes and
// middleware, the admin's shell, the e2e harness, migrations, dependencies and the deploy files. It also says when the
// site's browser tests (`pnpm test:e2e` in site/) must run: when what the site reads changed.
//
// `--targeted` is for each batch of a series (AGENTS.md): instead of the full suite for what every spec stands on, it
// runs the specs of the features, controllers and specs the batch touched, plus the smoke set (`SMOKE_SPECS`); the
// full suite then runs on the series' last batch. A path it can't place still runs the full suite.
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildForE2e } from './e2e-build.mjs'
import { pnpm } from './pnpm.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

/*
 * The lists below are kept by hand: which specs a feature's or a controller's change needs is a judgement the code
 * doesn't hold (a spec visits screens; it imports no feature). test/scripts/e2e-affected.test.ts fails instead when a
 * feature or controller is placed nowhere, a listed spec doesn't exist, or a spec is reached from nothing and isn't in
 * FULL_SUITE_SPECS.
 */

/** The specs of a core feature (`shade/features/<name>/`, a business part's `shade/modules/business/<name>/`, or a ported module's part `shade/modules/<module>/<name>/`, RS9a), where their names don't say it. Absent: `<name>.spec.ts`. */

/** The part a changed core file belongs to: `shade/modules/<module>/<part>/…` → the part (RS9a), else `shade/features/<name>/…` or `shade/modules/business/<name>/…`. */
const featureOfPath = file => /^shade\/modules\/[^/]+\/([^/]+)\//.exec(file)?.[1] ?? /^shade\/(?:features|business)\/([^/]+)\//.exec(file)?.[1]
export const FEATURE_SPECS = {
  'ai': ['ai-changes'],
  'audit': ['audit', 'audit-export'],
  'backups': ['backups', 'take-data', 'maintenance'],
  'cache': [],
  'consent': ['privacy'],
  // Codes and signed links (decision 0002 point 21.8): no screen; appointments' links are tested in its own suite.
  'codes': [],
  // Contacts (decision 0002 point 24): privacy finds and erases by them; the People screen has no spec of its own yet.
  'contacts': ['privacy'],
  'dashboard': ['dashboard'],
  'data': ['entries', 'lists'],
  'data-migrations': ['data-migrations'],
  'email': ['email', 'email-bounces', 'email-lists', 'email-messages'],
  // The generated admin list and form of a record entity (RS5e) stand on entries' entity routes and service.
  'entries': ['entries', 'lists', 'history', 'unsaved', 'languages', 'search', 'trash', 'presence', 'field-rules', 'entry-limits', 'entity-views'],
  'errors': ['errors', 'outside-services'],
  // The event bus is the kernel's (RS4a); its old paths still map here: webhooks deliver its events, errors resends their failed deliveries.
  'events': ['webhooks', 'errors'],
  'files': ['modules-processes'],
  // Fiscal records (decision 0002 point 21.9): no screen; the Personal data screen lists them, and retention's purges them.
  'fiscal-records': ['privacy', 'retention'],
  // The country rules (RS10b): no screen of their own; fiscal records carry the country, listed and purged through privacy and retention.
  'country': ['privacy', 'retention'],
  'country-nl': ['privacy', 'retention'],
  'health': ['modules', 'outside-services', 'installed-modules', 'data-migrations'],
  // Holds (decision 0002 point 21.5): no screen; commerce's checkout uses them.
  'holds': [],
  // Time rules (decision 0002 point 21.4): the opening-hours field, on appointments' screen.
  'time-rules': [],
  'instance-export': ['take-data'],
  'kv': ['modules-untrusted'],
  // The lifecycle guard (decision 0002 point 21.10): a helper with no screen; modules' tests cover its accounts.
  'lifecycle': [],
  'limits': ['usage'],
  'locations': ['locations'],
  'media': ['media', 'trash'],
  // The mailing lists (decision 0002 point 21.1): the Lists screen and the newsletter fixture's flow.
  'mailing-lists': ['email-lists'],
  // Money (decision 0002 point 21.2): its unit tests cover it; the money field shows it in lists.
  'money': ['entries', 'lists'],
  'notify': ['visitor-account-routes'],
  // Numbering (decision 0002 point 21.7): no screen; commerce's checkout and invoices use it.
  'numbering': [],
  'paths': ['entries', 'frontends'],
  'packages': ['module-setup', 'first-run', 'installed-modules', 'modules-approvals', 'modules-packages', 'modules-processes', 'modules-untrusted', 'slots'],
  'presence': ['presence'],
  'preview': ['frontends', 'previews'],
  'privacy': ['privacy'],
  'content-delivery': ['frontends', 'history', 'purge-targets', 'previews'],
  'queue': ['webhooks', 'channels'],
  'realtime': ['visitor-account-routes', 'presence'],
  'references': ['media'],
  'retention': ['retention', 'trash'],
  'search': ['search'],
  'programs': ['programs'],
  // Every spec signs in through the team (FULL below); a targeted batch runs these for it: the team's screens, its
  // tokens, the programs' tokens and the dialog that takes a copy of the instance's data (`TakeDataModal`).
  'team': ['team', 'team-profile', 'tokens', 'token-calls', 'programs', 'take-data', 'audit-export'],
  // Accounts sign in on the site (FULL below too); a targeted batch runs their screens, their roles and routes, the
  // organisations they belong to (decision 0009) and the personal data they leave.
  'accounts': ['visitor-accounts', 'visitor-account-roles', 'visitor-account-routes', 'organisations', 'privacy'],
  // Terms acceptance (decision 0002 point 21.11): no screen; the Personal data screen lists them, retention purges them.
  'terms': ['privacy', 'retention'],
  // Tax (decision 0002 point 21.6): the VAT rates screen.
  'tax': ['vat-rates'],
  'settings': ['settings', 'modules', 'maintenance', 'i18n', 'languages', 'admin-address'],
  'trash': ['trash'],
  'webhooks': ['webhooks'],
  // Channels (decision 0013): the team's chats.
  'channels': ['channels']
}

/** The API's controllers named after a spec or a feature above (`apps/api/src/http/controllers/<name>.ts`). */
export const CONTROLLER_FEATURES = {
  'about': ['about'], 'ai': ['ai-changes'], 'backups': ['backups', 'take-data'], 'collections': ['entries', 'lists', 'entry-limits'],
  'consent': ['privacy'], 'contacts': ['privacy'], 'links': [], 'dashboard': ['dashboard'], 'data-migrations': ['data-migrations'], 'email': ['email', 'email-bounces', 'email-lists', 'email-messages'], 'errors': ['errors'],
  'frontends': ['frontends'], 'groups': ['entry-limits'], 'health': ['health'], 'locations': ['locations'], 'media': ['media'],
  'module-health': ['modules', 'health'], 'organisations': ['organisations'], 'outbound-calls': ['installed-modules'], 'outside-services': ['outside-services'], 'module-approvals': ['modules-approvals'],
  'module-capabilities': ['installed-modules'], 'module-catalog': ['installed-modules'], 'installed-module-health': ['installed-modules'], 'module-oauth': ['installed-modules'], 'module-packages': ['modules-packages'], 'module-setup': ['module-setup'],
  // The flavour install pipeline (batch RS6c) and the first run on the owner link (batch RS6d).
  'module-flavours': ['modules-packages', 'first-run'], 'first-run': ['first-run', 'module-setup'],
  'module-processes': ['modules-processes'], 'module-trust': ['modules-approvals'], 'modules': ['installed-modules', 'incoming-webhooks'], 'presence': ['presence'], 'previews': ['previews'], 'privacy': ['privacy'], 'purge-targets': ['purge-targets', 'frontends'],
  'retention': ['retention'], 'roles': ['roles', 'module-roles', 'field-rules', 'entry-limits'], 'search': ['search'], 'take-data': ['take-data', 'audit-export'],
  'programs': ['programs'], 'settings': ['settings'], 'status': ['status'], 'tax': ['vat-rates'], 'trash': ['trash'], 'untrusted-modules': ['modules-untrusted'], 'upgrades': ['upgrades'], 'webhooks': ['webhooks'], 'channels': ['channels']
}

/**
 * The API's controllers every spec stands on (signing in, the team, accounts, the admin's files, icons, realtime updates, the
 * content API): changed, the full suite runs.
 */
export const FULL_CONTROLLERS = ['admin', 'auth', 'content', 'icons', 'sockets', 'team', 'accounts']

/**
 * The fixture modules the e2e instance installs (`e2e/server.ts`, `e2e/site-server.ts`), from
 * `shade/test/testing/fixtures/modules/<name>/`, with the specs that use them; `entry-probe`, which most specs use,
 * runs the full suite. A fixture not listed is used by unit tests only.
 */
export const FIXTURE_SPECS = {
  'backfill-probe': ['data-migrations'],
  'event-probe': ['installed-modules', 'webhooks', 'channels'],
  'newsletter-probe': ['email-lists'],
  'process-probe': ['modules-processes'],
  'slot-probe': ['module-roles', 'installed-modules', 'slots', 'zz-a11y'],
  'test-consent': ['privacy'],
  'account-probe': ['visitor-account-roles', 'visitor-account-routes'],
  'webhook-probe': ['incoming-webhooks']
}

/** The fixture modules whose change the site's browser tests see too (`e2e/site-server.ts`). */
const SITE_FIXTURES = ['test-consent']

/** Specs no feature or controller above leads to: what every spec stands on reaches them, so the full suite runs them. */
export const FULL_SUITE_SPECS = ['appearance', 'gallery', 'login', 'password-links', 'security', 'session', 'sidebar', 'team', 'team-profile', 'token-calls', 'tokens', 'visitor-account-roles', 'visitor-accounts', 'zz-a11y']

/**
 * The smoke set `--targeted` runs instead of the full suite for what every spec stands on: signing in, editing and
 * publishing, switching modules, and uploading a module, consenting to it and running it in the sandbox.
 */
export const SMOKE_SPECS = ['entries', 'login', 'installed-modules', 'modules-untrusted']

/** The sidebar's code: the specs that read it, which the admin's shell alone doesn't name (i18n reads its links by language). */
const SIDEBAR = /^apps\/admin\/app\/(?:layouts\/default\.vue|utils\/(?:build-admin-nav|sidebar-groups)\.ts)$/
export const SIDEBAR_SPECS = ['sidebar', 'i18n', 'zz-a11y']

/** What covers @shadestack/svg (packages/svg), which core's media library checks every uploaded SVG with. */
const SVG_SPECS = ['media']

/** Paths that need no browser test: docs, decisions, unit and integration tests, and scripts the e2e harness doesn't run. */
const NONE = [
  /\.md$/,
  /^docs\//,
  /^(shade\/)?test\//, /^shade\/module-sdk\/test\//, /^apps\/[^/]+\/test\//, /^packages\/[^/]+\/test\//,
  /^scripts\/(architecture\/|load\/|decisions|dependency-audit|better-auth-advisories|import-extensions|migration-add-only|installed-module-names|words|release-packages|release-gates|security-scan|deploy-smoke|deploy-update-check|dev-check|s3-check|test-affected|e2e-affected|install-guard|pnpm\.)/,
  // The account API's contract snapshot (`pnpm api:contract`): its own test checks it, no browser reads it.
  // The native install's flake: `nix flake check` tests it; the e2e instance runs from the sources.
  /^flake\.(nix|lock)$/, /^nix\//,
  /^api-contract\.json$/, /^dependency-audit\.json$/, /^\.pnpmfile\.cjs$/, /^\.github\//, /^LICENSE|^NOTICE|^BRAND\.md$/
]

/**
 * What every spec stands on: changed, the full suite runs. The reason is printed with it. Anything that matches no rule
 * at all runs the full suite too (see e2eScope).
 */
const FULL = [
  [/^shade\/kernel\//, 'the kernel (permissions, context, database, migrations)'],
  [/^shade\/(exports|module-sdk|sdk)\//, 'core\'s entry points, the module SDK or the read client'],
  [/^shade\/(?:modules\/accounts\/accounts|modules\/team\/team)\//, 'signing in, which every spec does first (team, accounts)'],
  [/^shade\/feature\.ts$|^shade\/(?:features|business)\/[^/]+\/feature\.ts$|^shade\/modules\/[^/]+\/[^/]+\/feature\.ts$|^shade\/fields\/feature\.ts$/, 'a feature\'s declaration'],
  [/^apps\/api\/src\/(?!http\/controllers\/)/, 'the API\'s routes, middleware, start-up or runtime'],
  [/^apps\/admin\//, 'the admin\'s shell'],
  [/^e2e\/(?!tests\/[^/]+\.spec\.ts$)/, 'the e2e harness'],
  [/^scripts\/test-/, 'the test database, Redis or slot the harness uses'],
  [/^scripts\/(e2e-(build|lock|shard)|locked)\./, 'the harness\'s build, lock or shards'],
  [/(^|\/)package\.json$|^pnpm-(lock|workspace)\.yaml$|(^|\/)tsconfig[^/]*\.json$|^vitest\.config\.ts$|^eslint\.config\.mjs$/, 'dependencies or build configuration'],
  [/^deploy\/|^docker-compose\.yml$|Dockerfile$|^\.dockerignore$|^apps\/api\/scripts\/build\.mjs$|^\.env\.example$/, 'the images, the deploy files or the sample environment']
]

/** What the site reads: changed, the site's own browser tests must run too. */
const SITE = [
  /^shade\/sdk\//, /^shade\/exports\/schema\.ts$/,
  /^shade\/features\/entries\/server\/published\.ts$/, /^shade\/features\/publishing\/server\/public/,
  /^apps\/api\/src\/routes\/(content|account)\.ts$/
]

/**
 * The browser tests for a set of changed files (paths from the shade repository's root, with `/`): `full` with its
 * reasons, or the specs (names without `.spec.ts`, sorted), and whether the site's tests must run too. `targeted`
 * (`--targeted`): what every spec stands on adds the smoke set and the specs of the feature or controller it is in,
 * listed in `smoke` with its reason, instead of running the full suite.
 */
export function e2eScope(changed, specs, { targeted = false } = {}) {
  const known = new Set(specs)
  const reasons = new Set()
  const smoke = new Set()
  const picked = new Set()
  let site = false
  for (const file of changed) {
    if (SITE.some(pattern => pattern.test(file))) site = true
    const fixture = /^shade\/test\/testing\/fixtures\/modules\/([^/]+)\//.exec(file)?.[1]
    if (fixture === 'entry-probe') {
      reasons.add(`${file}: the fixture plugin most specs use`)
      continue
    }
    if (fixture !== undefined && Object.hasOwn(FIXTURE_SPECS, fixture)) {
      FIXTURE_SPECS[fixture].forEach(name => picked.add(name))
      if (SITE_FIXTURES.includes(fixture)) site = true
      continue
    }
    if (NONE.some(pattern => pattern.test(file))) continue
    const full = FULL.find(([pattern]) => pattern.test(file))
    if (full && !targeted) {
      reasons.add(`${file}: ${full[1]}`)
      continue
    }
    if (full) {
      smoke.add(`${file}: ${full[1]}`)
      if (SIDEBAR.test(file)) SIDEBAR_SPECS.forEach(name => picked.add(name))
      // A feature's declaration, or the team's or the accounts' code: that feature's specs too.
      const feature = featureOfPath(file)
      if (feature !== undefined) (Object.hasOwn(FEATURE_SPECS, feature) ? FEATURE_SPECS[feature] : known.has(feature) ? [feature] : []).forEach(name => picked.add(name))
      continue
    }
    const spec = /^e2e\/tests\/([^/]+)\.spec\.ts$/.exec(file)?.[1]
    if (spec) {
      picked.add(spec)
      continue
    }
    // The field kinds (RS9d: `shade/modules/content/fields/<kind>/`, was `shade/fields/<kind>/`): their editors stand on entries' and lists' screens.
    if (/^shade\/(?:modules\/content\/)?fields\//.test(file)) {
      ['entries', 'lists'].forEach(name => picked.add(name))
      continue
    }
    const feature = featureOfPath(file)
    if (feature) {
      const listed = Object.hasOwn(FEATURE_SPECS, feature) ? FEATURE_SPECS[feature] : known.has(feature) ? [feature] : undefined
      if (listed === undefined) reasons.add(`${file}: the feature "${feature}" has no specs listed (FEATURE_SPECS)`)
      else listed.forEach(name => picked.add(name))
      continue
    }
    const controller = /^apps\/api\/src\/http\/controllers\/([^/]+)\.ts$/.exec(file)?.[1]
    if (controller) {
      if (Object.hasOwn(CONTROLLER_FEATURES, controller)) CONTROLLER_FEATURES[controller].forEach(name => picked.add(name))
      else if (FULL_CONTROLLERS.includes(controller) && targeted) {
        smoke.add(`${file}: a controller every spec stands on`)
        // The team's controller serves its tokens too: the team feature's specs.
        if (Object.hasOwn(FEATURE_SPECS, controller)) FEATURE_SPECS[controller].forEach(name => picked.add(name))
        else if (known.has(controller)) picked.add(controller)
      } else if (FULL_CONTROLLERS.includes(controller)) reasons.add(`${file}: a controller every spec stands on`)
      else reasons.add(`${file}: the controller "${controller}" has no specs listed (CONTROLLER_FEATURES)`)
      continue
    }
    if (/^packages\/svg\//.test(file)) {
      SVG_SPECS.forEach(name => picked.add(name))
      continue
    }
    // Core's texts for visitors (decision 0017; ES2): the consent banner and the site show them (the renderers' own
    // browser tests are shade-frontend's, decision 0016 point 12.6).
    if (/^shade\/locales\/[^/]+\.json$/.test(file)) {
      picked.add('privacy')
      site = true
      continue
    }
    reasons.add(`${file}: no rule places it`)
  }
  if (smoke.size) SMOKE_SPECS.forEach(name => picked.add(name))
  for (const name of picked) if (!known.has(name)) reasons.add(`the spec "${name}" is listed but e2e/tests/${name}.spec.ts doesn't exist`)
  if (reasons.size) return { full: true, reasons: [...reasons].sort(), specs: [], site, smoke: [] }
  return { full: false, reasons: [], specs: [...picked].sort(), site, smoke: [...smoke].sort() }
}

/** The options: the git ref to compare with, whether only to print the choice, and whether targeted (a series' batch). */
export function e2eAffectedOptions(args) {
  let base = 'origin/main'
  let dry = false
  let targeted = false
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--base') {
      base = args[++i]
      if (!base || base.startsWith('-')) throw new Error('--base needs a git ref')
    } else if (args[i] === '--dry') dry = true
    else if (args[i] === '--targeted') targeted = true
    else throw new Error(`Unknown argument ${args[i]}: use [--base <git ref>] [--dry] [--targeted]`)
  }
  return { base, dry, targeted }
}

function git(args) {
  const run = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
  if (run.status !== 0) throw new Error(`git ${args.join(' ')} failed:\n${run.stderr}`)
  return run.stdout.split('\n').map(line => line.trim()).filter(Boolean)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { base, dry, targeted } = e2eAffectedOptions(process.argv.slice(2))
    const changed = [...new Set([
      ...git(['diff', '--name-only', `${base}...HEAD`]),
      ...git(['diff', '--name-only', 'HEAD']),
      ...git(['ls-files', '--others', '--exclude-standard'])
    ])]
    const specs = readdirSync(resolve(root, 'e2e/tests')).filter(name => name.endsWith('.spec.ts')).map(name => name.slice(0, -'.spec.ts'.length))
    const scope = e2eScope(changed, specs, { targeted })
    if (scope.full) console.info(`The full suite, because:\n${scope.reasons.map(reason => `  - ${reason}`).join('\n')}`)
    else if (scope.smoke.length) {
      console.info(`Targeted (a batch of a series; the full suite runs on its last batch): the smoke set and these specs, instead of the full suite for:\n${scope.smoke.map(reason => `  - ${reason}`).join('\n')}`)
      console.info(`These specs: ${scope.specs.join(', ')}`)
    } else if (scope.specs.length) console.info(`These specs: ${scope.specs.join(', ')}`)
    else console.info(`No browser tests: nothing the specs exercise changed since ${base}.`)
    if (scope.site) console.info('The site reads what changed: run its browser tests too (pnpm test:e2e in site/).')
    if (!dry && (scope.full || scope.specs.length)) {
      // The admin and the API, each built only when what it is built from changed (e2e-build.mjs).
      buildForE2e()
      const files = scope.full ? [] : scope.specs.map(name => `tests/${name}.spec.ts`)
      process.exitCode = pnpm(['--filter', '@shadestack/e2e', 'e2e', ...files], { cwd: root, stdio: 'inherit' }).status ?? 1
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode ||= 1
  }
}
