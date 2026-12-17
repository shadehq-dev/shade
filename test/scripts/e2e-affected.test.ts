import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { CONTROLLER_FEATURES, e2eAffectedOptions, e2eScope, FEATURE_SPECS, FIXTURE_SPECS, FULL_CONTROLLERS, FULL_SUITE_SPECS, SMOKE_SPECS } from '../../scripts/e2e-affected.mjs'

const SPECS = readdirSync(fileURLToPath(new URL('../../e2e/tests', import.meta.url)))
  .filter(name => name.endsWith('.spec.ts')).map(name => name.slice(0, -'.spec.ts'.length))
// Core's parts: the features (decision 0002), as `features/<name>`, plus each module's parts (RS9a), as
// `modules/<module>/<part>` — so `shade/${part}/server/x.ts` is each part's server folder. (The business layer's parts
// moved into `modules/business/` in RS10a, so there is no `shade/business` folder to read.)
const FEATURES = [
  ...['features'].flatMap(folder => readdirSync(fileURLToPath(new URL(`../../shade/${folder}`, import.meta.url))).map(name => `${folder}/${name}`)),
  ...readdirSync(fileURLToPath(new URL('../../shade/modules', import.meta.url)))
    .flatMap(module => readdirSync(fileURLToPath(new URL(`../../shade/modules/${module}`, import.meta.url))).map(part => `modules/${module}/${part}`))
]
const CONTROLLERS = readdirSync(fileURLToPath(new URL('../../apps/api/src/http/controllers', import.meta.url)))
  .filter(name => name.endsWith('.ts')).map(name => name.slice(0, -'.ts'.length))

describe('the browser tests a branch needs (scripts/e2e-affected.mjs)', () => {
  it('runs none for docs, unit tests and scripts the harness does not use', () => {
    expect(e2eScope(['docs/decisions/0004-an-instance.md', 'shade/modules/media/media/README.md',
      'shade/test/modules/media/media/server/media.test.ts', 'apps/api/test/http/errors.test.ts', 'scripts/decisions.mjs', '.pnpmfile.cjs',
      'flake.nix', 'flake.lock', 'nix/module.nix', 'scripts/release-gates.mjs'], SPECS))
      .toEqual({ full: false, reasons: [], specs: [], site: false, smoke: [] })
  })

  it('runs a feature\'s specs, a changed spec itself, and a controller\'s specs', () => {
    expect(e2eScope(['shade/modules/delivery/content-delivery/server/frontends.ts', 'e2e/tests/media.spec.ts',
      'apps/api/src/http/controllers/webhooks.ts', 'shade/modules/search/search/server/query.ts'], SPECS).specs)
      .toEqual(['frontends', 'history', 'media', 'previews', 'purge-targets', 'search', 'webhooks'])
    expect(e2eScope(['shade/modules/content/fields/money/shared.ts'], SPECS).specs).toEqual(['entries', 'lists'])
    expect(e2eScope(['packages/svg/src/index.ts'], SPECS)).toMatchObject({ full: false, site: false, specs: ['media'] })
    expect(e2eScope(['shade/locales/nl.json'], SPECS)).toMatchObject({ full: false, site: true, specs: ['privacy'] })
  })

  it('runs the full suite for what every spec stands on, and says why', () => {
    for (const file of ['shade/kernel/permissions.ts', 'shade/kernel/db/migrations/0050_x.sql', 'shade/modules/team/team/server/auth.ts',
      'shade/modules/accounts/accounts/server/accounts.ts', 'apps/api/src/http/middleware/protection.ts', 'apps/admin/app/layouts/default.vue',
      'e2e/servers.ts', 'scripts/test-database.mjs', 'scripts/locked.mjs', 'pnpm-lock.yaml', 'apps/api/package.json', 'deploy/compose.yml',
      'docker-compose.yml', 'apps/api/Dockerfile', '.env.example', 'shade/module-sdk/contract.json', 'shade/modules/media/media/feature.ts']) {
      const scope = e2eScope([file], SPECS)
      expect(scope.full, file).toBe(true)
      expect(scope.reasons[0], file).toContain(file)
    }
  })

  it('runs the full suite for whatever it cannot place: a new feature, a new controller, an unknown path', () => {
    expect(e2eScope(['shade/features/brand-new/server/x.ts'], SPECS)).toMatchObject({ full: true, reasons: [expect.stringContaining('has no specs listed')] })
    expect(e2eScope(['apps/api/src/http/controllers/brand-new.ts'], SPECS)).toMatchObject({ full: true })
    expect(e2eScope(['somewhere/else.ts'], SPECS)).toMatchObject({ full: true, reasons: [expect.stringContaining('no rule places it')] })
    expect(e2eScope(['shade/modules/media/media/server/x.ts'], ['dashboard'])).toMatchObject({ full: true, reasons: [expect.stringContaining('media.spec.ts'), expect.stringContaining('trash.spec.ts')] })
  })

  it('targeted (a batch of a series): the smoke set and the touched specs instead of the full suite, never for what it cannot place', () => {
    // A structural batch: the kernel, a feature's declaration, the API's routes, the team's controller.
    const scope = e2eScope(['shade/kernel/permissions.ts', 'shade/modules/media/media/feature.ts', 'apps/api/src/routes/api.ts',
      'apps/api/src/http/controllers/team.ts', 'apps/api/src/http/controllers/webhooks.ts', 'shade/modules/search/search/server/query.ts'], SPECS, { targeted: true })
    expect(scope).toMatchObject({ full: false, reasons: [] })
    expect(scope.specs).toEqual([...new Set([...SMOKE_SPECS, ...FEATURE_SPECS.media!, ...FEATURE_SPECS.team!, 'webhooks', 'search'])].sort())
    expect(scope.smoke).toEqual([
      'apps/api/src/http/controllers/team.ts: a controller every spec stands on',
      'apps/api/src/routes/api.ts: the API\'s routes, middleware, start-up or runtime',
      'shade/kernel/permissions.ts: the kernel (permissions, context, database, migrations)',
      'shade/modules/media/media/feature.ts: a feature\'s declaration'
    ])
    // Without it: the full suite, as before.
    expect(e2eScope(['shade/kernel/permissions.ts'], SPECS)).toMatchObject({ full: true, smoke: [] })
    // Nothing structural: no smoke set added.
    expect(e2eScope(['shade/modules/search/search/server/query.ts'], SPECS, { targeted: true })).toMatchObject({ specs: ['search'], smoke: [] })
    // What it cannot place still runs the full suite.
    expect(e2eScope(['shade/kernel/permissions.ts', 'somewhere/else.ts'], SPECS, { targeted: true })).toMatchObject({ full: true, reasons: [expect.stringContaining('no rule places it')] })
    expect(e2eScope(['shade/features/brand-new/server/x.ts'], SPECS, { targeted: true })).toMatchObject({ full: true })
    for (const name of SMOKE_SPECS) expect(SPECS, name).toContain(name)
  })

  it('runs the specs that read the sidebar, i18n among them, for a change in its code, targeted', () => {
    for (const file of ['apps/admin/app/layouts/default.vue', 'apps/admin/app/utils/build-admin-nav.ts', 'apps/admin/app/utils/sidebar-groups.ts']) {
      expect(e2eScope([file], SPECS, { targeted: true }).specs, file).toEqual(expect.arrayContaining(['sidebar', 'i18n', 'zz-a11y']))
    }
  })

  it('runs the token specs for a change in the team\'s token code, targeted', () => {
    for (const file of ['shade/modules/team/team/server/team.ts', 'shade/modules/team/team/server/program-tokens.ts', 'apps/api/src/http/controllers/team.ts']) {
      expect(e2eScope([file], SPECS, { targeted: true }).specs, file).toEqual(expect.arrayContaining(['tokens', 'token-calls', 'programs']))
      expect(e2eScope([file], SPECS), file).toMatchObject({ full: true })
    }
  })

  it('runs the specs of a fixture plugin the e2e instance installs', () => {
    expect(e2eScope(['shade/test/testing/fixtures/modules/slot-probe/module.ts'], SPECS)).toMatchObject({ full: false, specs: expect.arrayContaining(['module-roles', 'slots']) })
    expect(e2eScope(['shade/test/testing/fixtures/modules/test-consent/module.ts'], SPECS)).toMatchObject({ full: false, specs: ['privacy'], site: true })
    expect(e2eScope(['shade/test/testing/fixtures/modules/entry-probe/module.ts'], SPECS)).toMatchObject({ full: true, reasons: [expect.stringContaining('fixture plugin most specs use')] })
    // One only unit tests use: none.
    expect(e2eScope(['shade/test/testing/fixtures/modules/loader-test/plugin.ts'], SPECS)).toMatchObject({ full: false, specs: [] })
    // Every fixture the e2e instance installs is listed.
    const installed = ['e2e/server.ts', 'e2e/site-server.ts']
      .flatMap(file => [...readFileSync(fileURLToPath(new URL(`../../${file}`, import.meta.url)), 'utf8').matchAll(/fixtures\/plugins\/([a-z-]+)/g)].map(match => match[1]!))
    for (const name of new Set(installed)) expect(name === 'entry-probe' || Object.hasOwn(FIXTURE_SPECS, name), name).toBe(true)
    for (const listed of Object.values(FIXTURE_SPECS)) for (const name of listed) expect(SPECS, name).toContain(name)
  })

  it('says when the site\'s browser tests must run too', () => {
    expect(e2eScope(['shade/features/entries/server/published.ts'], SPECS).site).toBe(true)
    expect(e2eScope(['apps/api/src/routes/content.ts'], SPECS)).toMatchObject({ full: true, site: true })
    expect(e2eScope(['shade/modules/media/media/server/media.ts'], SPECS).site).toBe(false)
  })

  it('lists only specs that exist, and every feature has specs or is part of the full suite', () => {
    for (const listed of [...Object.values(FEATURE_SPECS), ...Object.values(CONTROLLER_FEATURES)]) {
      for (const name of listed) expect(SPECS, name).toContain(name)
    }
    for (const feature of FEATURES) {
      const scope = e2eScope([`shade/${feature}/server/x.ts`], SPECS)
      expect(scope.full ? scope.reasons[0] : 'ok', feature).not.toContain('has no specs listed')
    }
  })

  it('places every controller: its specs are listed, or it is one every spec stands on', () => {
    for (const controller of CONTROLLERS) {
      const scope = e2eScope([`apps/api/src/http/controllers/${controller}.ts`], SPECS)
      expect(scope.full ? scope.reasons[0] : 'ok', controller).not.toContain('has no specs listed')
    }
    for (const controller of FULL_CONTROLLERS) {
      expect(CONTROLLERS, controller).toContain(controller)
      expect(e2eScope([`apps/api/src/http/controllers/${controller}.ts`], SPECS).reasons[0]).toContain('every spec stands on')
    }
  })

  it('reaches every spec from what it tests, or lists it among those only the full suite runs', () => {
    const reached = new Set<string>()
    const paths = [
      ...FEATURES.map(feature => `shade/${feature}/server/x.ts`),
      ...CONTROLLERS.map(controller => `apps/api/src/http/controllers/${controller}.ts`),
      'shade/modules/content/fields/text/shared.ts', 'packages/svg/src/x.ts'
    ]
    for (const path of paths) e2eScope([path], SPECS).specs.forEach(spec => reached.add(spec))
    // A new spec goes in a feature's or controller's list, or here when only what every spec stands on reaches it.
    expect(SPECS.filter(spec => !reached.has(spec)).sort()).toEqual([...FULL_SUITE_SPECS].sort())
  })

  it('reads its arguments: origin/main and a real run unless told otherwise', () => {
    expect(e2eAffectedOptions([])).toEqual({ base: 'origin/main', dry: false, targeted: false })
    expect(e2eAffectedOptions(['--dry', '--base', 'HEAD~1'])).toEqual({ base: 'HEAD~1', dry: true, targeted: false })
    expect(e2eAffectedOptions(['--targeted'])).toEqual({ base: 'origin/main', dry: false, targeted: true })
    expect(() => e2eAffectedOptions(['--base'])).toThrow('--base needs a git ref')
    expect(() => e2eAffectedOptions(['--all'])).toThrow('Unknown argument --all')
  })
})
