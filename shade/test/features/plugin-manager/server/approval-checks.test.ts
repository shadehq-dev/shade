import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { buildPluginPackage } from '../../../../plugin-sdk/tools/package.ts'
import { ADMIN_STYLE_PATH } from '../../../../features/plugin-manager/shared/admin-host.ts'
import type { AdvisoryList } from '../../../../features/plugin-manager/shared/trust.ts'
import { SHIPPED_ADVISORIES } from '../../../../features/plugin-manager/server/advisories.ts'
import { approvalChecks, unscopedRules } from '../../../../features/plugin-manager/server/approval-checks.ts'

/*
 * The approval flow's checks (decision 0011 point 6; plugin platform design §2.3 step 2, §8): worked out from the package
 * alone, nothing in it runs; information for the admin, each finding acknowledged before approving.
 */

const advisories: AdvisoryList = {
  asOf: '2026-10-23',
  advisories: [
    { package: 'lodash', versions: '<4.17.21', id: 'GHSA-35jh-r3h4-6jhm', summary: 'Command injection' },
    { package: '@scope/left-pad', versions: '>=1.0.0 <1.2.0', id: 'GHSA-aaaa-bbbb-cccc', summary: 'Made up for the test' }
  ]
}

const code = [
  'import { z } from "zod"',
  'import { spawn } from "node:child_process"',
  'import { createHash } from "node:crypto"',
  'import "node:fs/promises"',
  'import { definePlugin } from "@shadestack/plugin-sdk/server"',
  'const fixture = await import("@shadestack/plugin-sdk/testing")',
  'const key = process.env.API_KEY ?? process["env"].OTHER',
  'const api = "https://api.weather.example/v1"',
  'const cdn = "https://cdn.weather.example/x.png"',
  'const docs = "http://docs.other.example/help"',
  'export default definePlugin({ name: "weather", version: "1.0.0", description: "Weather" })'
].join('\n')

const pkg = (changes: Record<string, unknown> = {}) => ({
  format: 2,
  name: 'weather',
  version: '1.0.0',
  shade: '*',
  description: 'Weather',
  capabilities: {
    network: { need: 'required', params: { hosts: ['api.weather.example'] }, lines: ['api.weather.example'] },
    http: { need: 'optional', params: {}, lines: ['GET /now (public)'] }
  },
  uses: ['collections.posts.read'],
  adminPlaces: { widgets: ['now'] },
  bundled: ['lodash@4.17.20', '@scope/left-pad@1.1.0', '@scope/left-pad@1.2.0', 'zod-extra@1.0.0'],
  files: {
    'plugin.mjs': code,
    'admin-dist/pages/index.js': 'import "@shadestack/plugin-sdk/test-database"',
    [ADMIN_STYLE_PATH]: ':where([data-shade-plugin="weather"]) .flex{display:flex}body{margin:0}@keyframes weather-spin{from{opacity:0}to{opacity:1}}'
  },
  ...changes
})

describe('approvalChecks', () => {
  it('lists risky node imports, environment reads, test entry imports, undeclared hosts, unscoped styles and bundled dependencies on the advisory list', () => {
    const checks = approvalChecks(pkg(), advisories)
    // Imports: risky built-ins flagged, `node:crypto` and the shared modules not.
    expect(checks.imports).toEqual([
      { module: '@shadestack/plugin-sdk/server', risky: false },
      { module: '@shadestack/plugin-sdk/testing', risky: false },
      { module: 'node:child_process', risky: true },
      { module: 'node:crypto', risky: false },
      { module: 'node:fs/promises', risky: true },
      { module: 'zod', risky: false }
    ])
    // What it declares, to compare with what every start finds in its code.
    expect(checks.declared).toEqual({
      capabilities: [
        { name: 'network', need: 'required', lines: ['api.weather.example'] },
        { name: 'http', need: 'optional', lines: ['GET /now (public)'] }
      ],
      uses: ['collections.posts.read'],
      adminPlaces: ['widgets: now']
    })
    // Bundled packages on the advisory list, scoped names and ranges included; versions outside the range aren't.
    expect(checks.vulnerable).toEqual({
      asOf: '2026-10-23',
      bundled: 4,
      advisories: [
        { ...advisories.advisories[0], bundled: 'lodash@4.17.20' },
        { ...advisories.advisories[1], bundled: '@scope/left-pad@1.1.0' }
      ]
    })
    // Hosts in its code that `network` doesn't declare.
    expect(checks.hosts).toEqual({ declared: ['api.weather.example'], undeclared: ['cdn.weather.example', 'docs.other.example'] })
    expect(checks.testEntries).toEqual(['@shadestack/plugin-sdk/test-database', '@shadestack/plugin-sdk/testing'])
    expect(checks.environmentReads).toBe(2)
    expect(checks.stylesheetScoped).toBe(false)
    // Each finding once, with an id the admin acknowledges.
    expect(checks.findings.map(finding => finding.id)).toEqual([
      'import:node:child_process',
      'import:node:fs/promises',
      'advisory:lodash@4.17.20:GHSA-35jh-r3h4-6jhm',
      'advisory:@scope/left-pad@1.1.0:GHSA-aaaa-bbbb-cccc',
      'host:cdn.weather.example',
      'host:docs.other.example',
      'test-entry:@shadestack/plugin-sdk/test-database',
      'test-entry:@shadestack/plugin-sdk/testing',
      'environment:2',
      'stylesheet:'
    ])
    // Pure: the same package gives the same checks.
    expect(approvalChecks(pkg(), advisories)).toEqual(checks)

    // A package that doesn't list what it bundles: unknown, and that is a finding too. A wildcard host covers its
    // subdomains. No stylesheet: nothing to scope.
    const quiet = approvalChecks(pkg({
      bundled: undefined,
      capabilities: { network: { need: 'required', params: { hosts: ['*.weather.example', 'docs.other.example'] }, lines: [] } },
      files: { 'plugin.mjs': 'export default {}\nconst a = "https://api.weather.example"' }
    }), advisories)
    expect(quiet).toMatchObject({ vulnerable: null, hosts: { undeclared: [] }, testEntries: [], environmentReads: 0, stylesheetScoped: null })
    expect(quiet.findings).toEqual([{ id: 'bundled-unknown:', kind: 'bundled-unknown', subject: '' }])

    // The list shipped with this release: dated, no outside call.
    expect(SHIPPED_ADVISORIES.asOf).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(approvalChecks(pkg(), SHIPPED_ADVISORIES).vulnerable?.advisories.map(item => item.bundled)).toEqual(['lodash@4.17.20', 'lodash@4.17.20'])
  })

  it('flags calls of the global fetch and node network modules, past pluginFetch (decision 0011 point 13), not a method named fetch', () => {
    const calling = approvalChecks(pkg({
      files: {
        'plugin.mjs': [
          'import { pluginFetch } from "@shadestack/plugin-sdk/server"',
          'import { connect } from "node:tls"',
          'await pluginFetch(ctx, "https://api.weather.example/v1")',
          'await fetch("https://api.weather.example/v1")',
          'await globalThis.fetch(url)',
          'await globalThis["fetch"](url)',
          'await client.fetch(url); prefetch(url)'
        ].join('\n')
      }
    }), advisories)
    expect(calling.findings.filter(finding => finding.kind === 'fetch' || finding.kind === 'import')).toEqual([
      { id: 'import:node:tls', kind: 'import', subject: 'node:tls' },
      { id: 'fetch:3', kind: 'fetch', subject: '3' }
    ])
    expect(approvalChecks(pkg(), advisories).findings.some(finding => finding.kind === 'fetch')).toBe(false)
  })

  it('reads an advisory\'s several ranges: a version just inside each is on the list, one just outside is not', () => {
    const flagged = (bundled: string[]) => approvalChecks(pkg({ bundled }), SHIPPED_ADVISORIES).vulnerable!.advisories.map(item => item.bundled)
    // lodash: < 4.17.21 (command injection), and 4.0.0 to 4.17.23 (code injection in _.template). 4.18.0 on is safe.
    expect(flagged(['lodash@4.17.20', 'lodash@4.17.21', 'lodash@4.17.23', 'lodash@4.18.0'])).toEqual(['lodash@4.17.20', 'lodash@4.17.20', 'lodash@4.17.21', 'lodash@4.17.23'])
    // minimist: >= 1.0.0 < 1.2.6, or < 0.2.4. 0.2.4 to 0.x and 1.2.6 on are safe.
    expect(flagged(['minimist@0.2.3', 'minimist@0.2.4', 'minimist@0.9.9', 'minimist@1.0.0', 'minimist@1.2.5', 'minimist@1.2.6'])).toEqual(['minimist@0.2.3', 'minimist@1.0.0', 'minimist@1.2.5'])
    // node-fetch: < 2.6.7, or >= 3.0.0 < 3.1.1. 2.6.7 to 2.x and 3.1.1 on are safe.
    expect(flagged(['node-fetch@2.6.6', 'node-fetch@2.6.7', 'node-fetch@2.9.0', 'node-fetch@3.0.0', 'node-fetch@3.1.0', 'node-fetch@3.1.1'])).toEqual(['node-fetch@2.6.6', 'node-fetch@3.0.0', 'node-fetch@3.1.0'])
    // Each entry names its GHSA id and the advisory's own summary.
    expect(SHIPPED_ADVISORIES.advisories.map(item => item.id)).toEqual(['GHSA-35jh-r3h4-6jhm', 'GHSA-r5fr-rjxr-66jc', 'GHSA-xvch-5gv4-984h', 'GHSA-r683-j2x4-v87g'])
  })

  it('finds style rules outside the plugin’s own markup, and passes a stylesheet `shade-plugin build` scoped', async () => {
    expect(unscopedRules(':where([data-shade-plugin="weather"]) .a, :where([data-shade-plugin="weather"]) :is(.b, .c){color:red}', 'weather')).toEqual([])
    expect(unscopedRules('@media (min-width:640px){:where([data-shade-plugin="weather"]) .sm\\:flex{display:flex}.card{color:red}}', 'weather')).toEqual(['.card'])
    expect(unscopedRules(':where([data-shade-plugin="other"]) .a{color:red}', 'weather')).toEqual([':where([data-shade-plugin="other"]) .a'])
    expect(unscopedRules('@import url("x.css");@scope (body){.a{color:red}}', 'weather')).toEqual(['@import url("x.css")', '@scope (body)'])
    expect(unscopedRules('/* body{} */@font-face{font-family:weather-sans}@keyframes weather-x{from{opacity:0}}', 'weather')).toEqual([])
    // What the build makes of a real plugin's stylesheet (Tailwind's output included) keeps to its own markup.
    const built = await buildPluginPackage(fileURLToPath(new URL('../../../testing/fixtures/plugins/package-probe', import.meta.url)))
    const style = built.files[ADMIN_STYLE_PATH]
    expect(style).toBeTruthy()
    expect(unscopedRules(style!, built.name)).toEqual([])
    expect(approvalChecks(built, SHIPPED_ADVISORIES).stylesheetScoped).toBe(true)
  }, 60_000)
})
