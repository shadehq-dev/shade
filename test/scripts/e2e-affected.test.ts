import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { CONTROLLER_FEATURES, e2eAffectedOptions, e2eScope, FEATURE_SPECS } from '../../scripts/e2e-affected.mjs'

const SPECS = readdirSync(fileURLToPath(new URL('../../e2e/tests', import.meta.url)))
  .filter(name => name.endsWith('.spec.ts')).map(name => name.slice(0, -'.spec.ts'.length))
const FEATURES = readdirSync(fileURLToPath(new URL('../../shade/features', import.meta.url)))

describe('the browser tests a branch needs (scripts/e2e-affected.mjs)', () => {
  it('runs none for docs, unit tests and scripts the harness does not use', () => {
    expect(e2eScope(['docs/decisions/0002-an-instance-anywhere-docker-runs.md', 'shade/features/media/README.md',
      'shade/test/features/media/server/media.test.ts', 'apps/api/test/http/errors.test.ts', 'scripts/decisions.mjs'], SPECS))
      .toEqual({ full: false, reasons: [], specs: [], site: false })
  })

  it('runs a feature\'s specs, a changed spec itself, and a controller\'s specs', () => {
    expect(e2eScope(['shade/features/publishing/server/releases.ts', 'e2e/tests/media.spec.ts',
      'apps/api/src/http/controllers/webhooks.ts', 'shade/features/search/server/query.ts'], SPECS).specs)
      .toEqual(['frontends', 'history', 'media', 'releases', 'reviews', 'scheduled-publishing', 'search', 'webhooks'])
    expect(e2eScope(['shade/fields/money/shared.ts'], SPECS).specs).toEqual(['entries', 'lists'])
    expect(e2eScope(['packages/render/src/island.ts'], SPECS)).toMatchObject({ full: false, site: true, specs: expect.arrayContaining(['render-dom', 'interactions']) })
  })

  it('runs the full suite for what every spec stands on, and says why', () => {
    for (const file of ['shade/kernel/permissions.ts', 'shade/kernel/db/migrations/0050_x.sql', 'shade/features/team/server/auth.ts',
      'shade/features/users/server/users.ts', 'apps/api/src/http/middleware/protection.ts', 'apps/admin/app/layouts/default.vue',
      'e2e/servers.ts', 'scripts/test-database.mjs', 'pnpm-lock.yaml', 'apps/api/package.json', 'deploy/compose.yml',
      'docker-compose.yml', 'apps/api/Dockerfile', 'shade/plugin-sdk/contract.json', 'shade/features/media/feature.ts']) {
      const scope = e2eScope([file], SPECS)
      expect(scope.full, file).toBe(true)
      expect(scope.reasons[0], file).toContain(file)
    }
  })

  it('runs the full suite for whatever it cannot place: a new feature, a new controller, an unknown path', () => {
    expect(e2eScope(['shade/features/brand-new/server/x.ts'], SPECS)).toMatchObject({ full: true, reasons: [expect.stringContaining('has no specs listed')] })
    expect(e2eScope(['apps/api/src/http/controllers/brand-new.ts'], SPECS)).toMatchObject({ full: true })
    expect(e2eScope(['somewhere/else.ts'], SPECS)).toMatchObject({ full: true, reasons: [expect.stringContaining('no rule places it')] })
    expect(e2eScope(['shade/features/media/server/x.ts'], ['dashboard'])).toMatchObject({ full: true, reasons: [expect.stringContaining('media.spec.ts')] })
  })

  it('says when the site\'s browser tests must run too', () => {
    expect(e2eScope(['shade/features/entries/server/published.ts'], SPECS).site).toBe(true)
    expect(e2eScope(['apps/api/src/routes/content.ts'], SPECS)).toMatchObject({ full: true, site: true })
    expect(e2eScope(['shade/features/media/server/media.ts'], SPECS).site).toBe(false)
  })

  it('lists only specs that exist, and every feature has specs or is part of the full suite', () => {
    for (const listed of [...Object.values(FEATURE_SPECS), ...Object.values(CONTROLLER_FEATURES)]) {
      for (const name of listed) expect(SPECS, name).toContain(name)
    }
    for (const feature of FEATURES) {
      const scope = e2eScope([`shade/features/${feature}/server/x.ts`], SPECS)
      expect(scope.full ? scope.reasons[0] : 'ok', feature).not.toContain('has no specs listed')
    }
  })

  it('reads its arguments: origin/main and a real run unless told otherwise', () => {
    expect(e2eAffectedOptions([])).toEqual({ base: 'origin/main', dry: false })
    expect(e2eAffectedOptions(['--dry', '--base', 'HEAD~1'])).toEqual({ base: 'HEAD~1', dry: true })
    expect(() => e2eAffectedOptions(['--base'])).toThrow('--base needs a git ref')
    expect(() => e2eAffectedOptions(['--all'])).toThrow('Unknown argument --all')
  })
})
