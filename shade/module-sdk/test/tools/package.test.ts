import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { generateModuleKeys, signatureOf } from '../../../modules/packages/packages/server/signatures.ts'
import { asksForMore } from '../../../kernel/modules/capabilities/index.ts'
import { compileDashPages } from '../../tools/dash.ts'
import { buildModulePackage, bundledPackagesOf, changelogFromMarkdown, fromTransport, loadModuleManifest, neededDeclaration, signModulePackage, transportOf } from '../../tools/package.ts'

// Core's fixture module: server code, a table with its migration, an admin page with texts, a site head part.
const probe = fileURLToPath(new URL('../../../test/testing/fixtures/modules/package-probe', import.meta.url))
// Inside the repository, so the bundle's imports of the SDK, zod and drizzle resolve as they will on an instance.
const scratch = fileURLToPath(new URL('../../../.data/package-test', import.meta.url))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

describe('packaging a module (decision 0011)', () => {
  it('puts the bundled server code, migrations, compiled dash pages, texts and site sources in the package directory', async () => {
    const { manifest: pkg, files } = await buildModulePackage(probe)
    expect(pkg).toMatchObject({ format: 3, name: 'dev-probe', version: '0.0.1', shade: '*' })
    const paths = pkg.files.map(ref => ref.path)
    expect(paths).toEqual(expect.arrayContaining([
      'module.mjs',
      'migrations/meta/_journal.json',
      'dash-dist/dash/ProbePage.mjs',
      'dash-dist/style.css',
      'dash/locales/en.json',
      'dash/locales/nl.json',
      'site/Head.astro',
      'site/index.ts',
      'shared/actions.ts'
    ]))
    // The admin's sources are compiled, not shipped.
    expect(paths.some(path => path.endsWith('.vue'))).toBe(false)
    expect(paths.some(path => path.endsWith('.test.ts'))).toBe(false)
    expect(paths.some(path => path.startsWith('server/'))).toBe(false)
    // Every file's bytes are in the files map, keyed by path.
    for (const ref of pkg.files) expect(files.get(ref.path)).toBeInstanceOf(Buffer)
    // Its CHANGELOG.md, by version (batch UP1); the Unreleased heading is no version.
    expect(pkg.changelog).toEqual([{ version: '0.0.1', notes: '- The first version: a probe page and its table.' }])
  })

  it('reads a CHANGELOG.md by version heading, newest first as written, and refuses notes that are too long (batch UP1)', () => {
    const markdown = '# shop\r\n\r\n## 1.2.0 (24 November 2026)\r\n\r\n- Gift cards.\r\n\r\n## v1.1.0\n\n- Coupons.\n- Fixes.\n\n## Notes\n\nNot a version.\n'
    expect(changelogFromMarkdown(markdown, 'shop')).toEqual([
      { version: '1.2.0', notes: '- Gift cards.' },
      { version: '1.1.0', notes: '- Coupons.\n- Fixes.' }
    ])
    expect(changelogFromMarkdown('No headings at all.', 'shop')).toEqual([])
    const many = Array.from({ length: 40 }, (_, index) => `## 1.0.${40 - index}\n\n- A change.`).join('\n\n')
    expect(changelogFromMarkdown(many, 'shop').map(entry => entry.version).slice(0, 2)).toEqual(['1.0.40', '1.0.39'])
    expect(changelogFromMarkdown(many, 'shop')).toHaveLength(30)
    expect(() => changelogFromMarkdown(`## 1.0.0\n\n${'x'.repeat(4001)}`, 'shop')).toThrow('longer than 4000 characters')
  })

  it('writes what the module can do beyond the admin into the package, covered by its signature (decision 0011)', async () => {
    const accountProbe = fileURLToPath(new URL('../../../test/testing/fixtures/modules/account-probe', import.meta.url))
    const { manifest: pkg } = await buildModulePackage(accountProbe)
    // Its capabilities declaration, resolved: each capability with the lines its parts give it (decision 0011).
    expect(pkg.capabilities).toEqual({
      http: { need: 'required', params: {}, lines: ['DELETE /notes/:id (account)', 'GET /members/ping (account: ping)', 'GET /notes (account)', 'GET /ping (public)', 'GET /tasks (account: tasks.read)', 'POST /notes (account)', 'POST /roles (account: tasks.manage)'] },
      // Its user roles (decision 0009): each role, scope, ability and what it assigns, a line each; its user routes and
      // the roles it shares; its tables referring to accounts.
      accounts: {
        need: 'required',
        params: {},
        lines: [
          'role helper', 'role helper per places', 'role helper: tasks.read', 'role keeper', 'role keeper can give helper', 'role keeper per places', 'role keeper: tasks.manage', 'role keeper: tasks.read',
          'role member', 'role member everywhere', 'role member: ping',
          'route DELETE /notes/:id', 'route GET /members/ping (ping)', 'route GET /notes', 'route GET /tasks (tasks.read)', 'route POST /notes', 'route POST /roles (tasks.manage)',
          'shared role helper', 'table account_probe_notes', 'table account_probe_profiles'
        ]
      },
      personalData: { need: 'required', params: {}, lines: ['notes'] }
    })
    // What its own actor may do, beside the declaration.
    expect(pkg.uses).toEqual([])
    // The package-probe: one public route, nothing of accounts, and why its head part needs no consent (decision 0017 point 6).
    expect((await buildModulePackage(probe)).manifest.capabilities).toEqual({
      http: { need: 'required', params: {}, lines: ['GET /hello (public)', 'GET /notes (session)'] },
      consent: { need: 'required', params: {}, lines: ['exempt: Its head part adds one meta tag: no cookie, nothing loaded or sent.'] }
    })

    // Signed with the rest: a declaration changed after signing (to hide a user route) no longer verifies.
    const keys = generateModuleKeys()
    const trusted = [{ name: 'rg-digital', publicKey: keys.publicKey }]
    const signed = signModulePackage(pkg, keys.privateKeyPem, 'rg-digital')
    expect(signatureOf(signed as unknown as Record<string, unknown>, trusted).status).toBe('trusted')
    const hidden = { ...signed, capabilities: { ...signed.capabilities, accounts: { ...signed.capabilities!.accounts!, lines: [] } } }
    expect(() => signatureOf(hidden as unknown as Record<string, unknown>, trusted)).toThrow(/changed after it was signed/)
    // So does one with its uses changed.
    expect(() => signatureOf({ ...signed, uses: ['media.read'] } as unknown as Record<string, unknown>, trusted)).toThrow(/changed after it was signed/)
  })

  it('refuses a module whose site head part declares neither consent categories nor an exemption (decision 0002 point 9.3)', async () => {
    const dir = join(scratch, 'heady')
    mkdirSync(join(dir, 'site'), { recursive: true })
    writeFileSync(join(dir, 'site', 'index.ts'), 'export const head = null\n')
    writeFileSync(join(dir, 'module.ts'), [
      'import { defineModule } from \'@shadestack/module-sdk/server\'',
      'export default defineModule({ name: \'heady\', version: \'0.1.0\', shade: \'*\', description: \'A head part, no consent\' })',
      ''
    ].join('\n'))
    await expect(buildModulePackage(dir)).rejects.toThrow('Module "heady": its site part has a head part: declare consent categories for what it loads, or consent.exempt with the reason it needs no consent')
  })

  it('refuses a manifest whose parts need a capability it does not declare, naming it (decision 0011)', async () => {
    // A folder for each version: a manifest is imported once per path.
    let made = 0
    let dir = ''
    const plugin = (capabilities: string) => {
      dir = join(scratch, `undeclared-${made++}`)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'module.ts'), [
        'import { defineModule } from \'@shadestack/module-sdk/server\'',
        `export default defineModule({ name: 'undeclared', version: '0.0.1', shade: '*', description: 'Declares too little',${capabilities}`,
        '  server: { routes: [{ method: \'GET\', path: \'/count\', auth: \'public\', rateLimit: { limit: 60, windowMs: 60000, key: \'ip\' }, handler: async () => null }] },',
        '  schedules: [{ name: \'tidy\', intervalMs: 60000, run: async () => {} }] })',
        ''
      ].join('\n'))
    }
    plugin('')
    await expect(buildModulePackage(dir)).rejects.toThrow(/does not declare what its manifest needs:\n- its manifest needs the http capability for GET \/count \(public\): add capabilities\.http\n- its manifest needs the schedule capability for tidy \(every 60 s\): add capabilities\.schedule/)
    plugin(' capabilities: { http: {} },')
    await expect(buildModulePackage(dir)).rejects.toThrow(/add capabilities\.schedule/)
    // `shade-module capabilities` prints what it needs, keeping what it declares.
    expect(neededDeclaration(await loadModuleManifest(dir))).toEqual({ http: {}, schedule: {} })
    plugin(' capabilities: { http: {}, schedule: { need: \'optional\' } },')
    const { manifest: pkg } = await buildModulePackage(dir)
    expect(pkg.capabilities).toEqual({
      http: { need: 'required', params: {}, lines: ['GET /count (public)'] },
      schedule: { need: 'optional', params: {}, lines: ['tidy (every 60 s)'] }
    })
    // A capability or parameter SHADE does not know is refused, never ignored.
    plugin(' capabilities: { http: {}, schedule: {}, telepathy: {} },')
    await expect(buildModulePackage(dir)).rejects.toThrow(/capabilities\.telepathy is not a capability this SHADE knows/)
    plugin(' capabilities: { http: { hosts: [] }, schedule: {} },')
    await expect(buildModulePackage(dir)).rejects.toThrow(/capabilities\.http/)
  })

  it('writes the packages it bundles, by name and version, for the advisory check (decision 0011)', () => {
    const root = join(scratch, 'bundled')
    mkdirSync(join(root, 'node_modules', '@scope', 'kit', 'lib'), { recursive: true })
    mkdirSync(join(root, 'node_modules', 'left-pad'), { recursive: true })
    writeFileSync(join(root, 'node_modules', '@scope', 'kit', 'package.json'), '{ "name": "@scope/kit", "version": "2.1.0" }')
    writeFileSync(join(root, 'node_modules', 'left-pad', 'package.json'), '{ "name": "left-pad", "version": "1.3.0" }')
    expect(bundledPackagesOf([
      join(root, 'server', 'index.ts'),
      join(root, 'node_modules', '@scope', 'kit', 'lib', 'a.js'),
      join(root, 'node_modules', '@scope', 'kit', 'lib', 'b.js'),
      join(root, 'node_modules', 'left-pad', 'index.js')
    ])).toEqual(['@scope/kit@2.1.0', 'left-pad@1.3.0'])
  })

  it('refuses a module whose own code reads environment variables: its secrets are encrypted settings', async () => {
    const dir = join(scratch, 'env-reader')
    mkdirSync(join(dir, 'server'), { recursive: true })
    writeFileSync(join(dir, 'server', 'key.ts'), 'export const apiKey = () => process.env.MY_API_KEY ?? \'\'\n')
    writeFileSync(join(dir, 'module.ts'), [
      'import { defineModule } from \'@shadestack/module-sdk/server\'',
      'import { apiKey } from \'./server/key\'',
      'export default defineModule({ name: \'env-reader\', version: \'0.0.1\', shade: \'*\', description: \'Reads its key from the environment\',',
      '  server: { routes: [{ method: \'GET\', path: \'/key\', handler: async () => ({ set: apiKey() !== \'\' }) }] } })',
      ''
    ].join('\n'))
    await expect(buildModulePackage(dir)).rejects.toThrow(/reads environment variables \(server\/key\.ts\).*settings\.secrets/)
    // The fixture module, which reads none, packages as before.
    await expect(buildModulePackage(probe)).resolves.toMatchObject({ manifest: { name: 'dev-probe' } })
  })

  it('warns when a module\'s own code calls out past moduleFetch: the global fetch or node\'s network modules (decision 0011 point 13), and refuses it in a release build', async () => {
    const dir = join(scratch, 'direct-caller')
    mkdirSync(join(dir, 'server'), { recursive: true })
    writeFileSync(join(dir, 'server', 'weather.ts'), [
      'import { request } from \'node:https\'',
      'export const now = async () => (await fetch(\'https://api.weather.example/now\')).json()',
      'export const raw = request',
      ''
    ].join('\n'))
    writeFileSync(join(dir, 'server', 'polite.ts'), 'export const viaSdk = (client: { fetch: (url: string) => unknown }) => client.fetch(\'https://api.weather.example\')\n')
    writeFileSync(join(dir, 'module.ts'), [
      'import { defineModule } from \'@shadestack/module-sdk/server\'',
      'import { now, raw } from \'./server/weather\'',
      'import { viaSdk } from \'./server/polite\'',
      'export const used = [now, raw, viaSdk]',
      'export default defineModule({ name: \'direct-caller\', version: \'0.0.1\', shade: \'*\', description: \'Calls out itself\', capabilities: { http: {} },',
      '  server: { routes: [{ method: \'GET\', path: \'/now\', handler: async () => null }] } })',
      ''
    ].join('\n'))
    const warnings: string[] = []
    // A warning, not a refusal: nothing can stop trusted code that sets out to call around moduleFetch (decision 0011).
    await expect(buildModulePackage(dir, { onWarning: message => warnings.push(message) })).resolves.toMatchObject({ manifest: { name: 'direct-caller' } })
    expect(warnings).toEqual([expect.stringMatching(/^Module "direct-caller" calls out past moduleFetch \(server\/weather\.ts: fetch, node:https\)\. Use moduleFetch\(ctx, url, init\)/)])
    // The fixture module calls nothing itself: no warning.
    const quiet: string[] = []
    await buildModulePackage(probe, { onWarning: message => quiet.push(message) })
    expect(quiet.filter(message => message.includes('moduleFetch'))).toEqual([])
    // A package the release job signs (`release: true`) is refused instead: the official catalogue's code goes through the SDK's network capability.
    await expect(buildModulePackage(dir, { release: true })).rejects.toThrow(/^Module "direct-caller" calls out past moduleFetch \(server\/weather\.ts: fetch, node:https\)\..*release/)
    await expect(buildModulePackage(probe, { release: true })).resolves.toMatchObject({ manifest: { name: 'dev-probe' } })
  })

  it('refuses a module whose shipped code imports the SDK’s testing entry; its tests and e2e/ may (decision 0009)', async () => {
    const dir = join(scratch, 'test-helper-user')
    for (const folder of ['server', 'site', 'e2e']) mkdirSync(join(dir, folder), { recursive: true })
    const plugin = (imports: string) => writeFileSync(join(dir, 'module.ts'), [
      'import { defineModule } from \'@shadestack/module-sdk/server\'',
      imports,
      'export default defineModule({ name: \'test-helper-user\', version: \'0.0.1\', shade: \'*\', description: \'Imports a test helper\', capabilities: { http: {} },',
      '  server: { routes: [{ method: \'GET\', path: \'/x\', handler: async () => null }] } })',
      ''
    ].join('\n'))
    // Its tests and browser tests use the testing entry: that is what it is for.
    writeFileSync(join(dir, 'server', 'groups.test.ts'), 'import { accountRouteContext } from \'@shadestack/module-sdk/testing\'\nexport const made = accountRouteContext\n')
    writeFileSync(join(dir, 'e2e', 'seed.ts'), 'import { tables } from \'@shadestack/module-sdk/testing\'\nexport const seeded = tables\n')
    plugin('')
    await expect(buildModulePackage(dir)).resolves.toMatchObject({ manifest: { name: 'test-helper-user' } })

    // Its server code, through any file the manifest imports.
    writeFileSync(join(dir, 'server', 'groups.ts'), 'import { accountRouteContext } from \'@shadestack/module-sdk/testing\'\nexport const asVisitor = accountRouteContext\n')
    plugin('import { asVisitor } from \'./server/groups\'\nexport const used = asVisitor')
    await expect(buildModulePackage(dir)).rejects.toThrow(/test entries outside its tests \(server\/groups\.ts: @shadestack\/module-sdk\/testing\)/)
    // A site part, shipped as source.
    plugin('')
    writeFileSync(join(dir, 'site', 'index.ts'), 'export { tables } from "@shadestack/module-sdk/testing"\n')
    await expect(buildModulePackage(dir)).rejects.toThrow(/test entries outside its tests \(site\/index\.ts: @shadestack\/module-sdk\/testing\)/)
    // Imported by a template literal.
    writeFileSync(join(dir, 'site', 'index.ts'), 'export const load = () => import(`@shadestack/module-sdk/test-database`)\n')
    await expect(buildModulePackage(dir)).rejects.toThrow(/test entries outside its tests \(site\/index\.ts: @shadestack\/module-sdk\/test-database\)/)
  })

  it('bundles the module’s own code and leaves SHADE’s SDK, zod and drizzle to the instance', async () => {
    const { files } = await buildModulePackage(probe)
    const code = files.get('module.mjs')!.toString('utf8')
    expect(code).toMatch(/from ["']@shadestack\/module-sdk\/server["']/)
    expect(code).toMatch(/from ["']drizzle-orm["']/)
    expect(code).not.toMatch(/from ["']\.\/server\//)
    // Unpacked, the folder works like the module's own: module.mjs is its manifest.
    mkdirSync(scratch, { recursive: true })
    writeFileSync(join(scratch, 'module.mjs'), code)
    const manifest = (await import(pathToFileURL(join(scratch, 'module.mjs')).href) as { default: { name: string, server?: { routes?: unknown[] } } }).default
    expect(manifest.name).toBe('dev-probe')
    expect(manifest.server?.routes?.length).toBeGreaterThan(0)
  })

  it('imports Node’s own modules by their node: name, the only form an instance takes, however a package wrote them', async () => {
    const dir = join(scratch, 'bare-builtin')
    mkdirSync(join(dir, 'server'), { recursive: true })
    // As some packages on npm write it (fflate, through satori).
    writeFileSync(join(dir, 'server', 'require.ts'), 'import { createRequire } from \'module\'\nimport { join } from \'node:path\'\nexport const made = [createRequire, join]\n')
    writeFileSync(join(dir, 'module.ts'), [
      'import { defineModule } from \'@shadestack/module-sdk/server\'',
      'import { made } from \'./server/require\'',
      'export const used = made',
      'export default defineModule({ name: \'bare-builtin\', version: \'0.0.1\', shade: \'*\', description: \'Imports a module by its bare name\', capabilities: { http: {} },',
      '  server: { routes: [{ method: \'GET\', path: \'/x\', handler: async () => null }] } })',
      ''
    ].join('\n'))
    const code = (await buildModulePackage(dir)).files.get('module.mjs')!.toString('utf8')
    expect(code).toMatch(/from ["']node:module["']/)
    expect(code).toMatch(/from ["']node:path["']/)
    expect(code).not.toMatch(/from ["']module["']/)
  })

  it('compiles admin pages to modules that take Vue, components and composables from the admin', async () => {
    const { files } = await buildModulePackage(probe)
    const page = files.get('dash-dist/dash/ProbePage.mjs')!.toString('utf8')
    // Nothing to resolve in the browser: Vue and the auto-imported names are read from the admin's host global.
    expect(page).not.toMatch(/\bfrom\s*["']|\bimport\s*\(/)
    expect(page).toContain('globalThis.__shadeDash.vue')
    expect(page).toContain('globalThis.__shadeDash.imports')
    expect(page).toContain('globalThis.__shadeDash.resolveComponent')
    // The default export's name is the minifier's, which may hold a `$`.
    expect(page).toMatch(/export\s*\{\s*[\w$]+ as default\s*\}/)
    // Its Tailwind classes, on the admin's own variables, without Tailwind's theme or base styles.
    const css = files.get('dash-dist/style.css')!.toString('utf8')
    // In the admin's utilities layer, and only inside the module's own markup (decision 0012): never on the admin's
    // own screens, and inside its markup after the admin's classes, at their specificity.
    const root = ':where([data-shade-module=dev-probe])'
    expect(css).toMatch(/@layer utilities\{[^]*:where\(\[data-shade-module=dev-probe\]\) \.text-muted\{color:var\(--ui-text-muted\)\}/)
    expect(css).not.toContain('utilities.modules')
    expect(css).not.toMatch(/[{}]\.text-muted\{/)
    // Its pages' own scoped style, inside the module's markup too.
    expect(css).toMatch(/:where\(\[data-shade-module=dev-probe\]\) \.probe-box\[data-v-[0-9a-f]{8}\]\{border-style:dashed\}/)
    expect(css).not.toMatch(/--color-red-500:|\*,:after,:before\{box-sizing/)
    expect(css.split(root).length).toBeGreaterThan(2)
  })

  it('builds a package whose pages side-effect-import a shared module that compiles to nothing: esbuild emits a zero-byte chunk, and it ships', async () => {
    const dir = join(scratch, 'empty-chunk')
    mkdirSync(join(dir, 'dash'), { recursive: true })
    mkdirSync(join(dir, 'shared'), { recursive: true })
    // Nothing at runtime: the augmentation is types, erased, and the const no page value-imports is tree-shaken, so
    // the module compiles to nothing. Pages import it for its side effects (as the official modules' pages do for
    // their actions' type augmentation). With three or more entries in the build esbuild's splitting puts the shared,
    // empty module in a chunk of its own — zero bytes, so the same hash name in every module — and the pages keep
    // their import of it by path. The package must carry that file: format 2 had no size field, format 3's must take
    // zero, or the release build refuses modules whose pages are fine.
    writeFileSync(join(dir, 'shared', 'actions.ts'), [
      'export const ACTIONS = { \'empty-chunk.read\': [] } as const',
      '',
      'declare module \'@shadestack/module-sdk/shared\' {',
      '  interface ActionRegistry {',
      '    \'empty-chunk.read\': true',
      '  }',
      '}',
      ''
    ].join('\n'))
    const page = (id: string, actions: boolean) => [
      '<script setup lang="ts">',
      ...(actions ? ['import \'../shared/actions\''] : []),
      '</script>',
      '',
      '<template>',
      '  <UDashboardPanel id="empty-chunk">',
      '    <template #header><DashTopBar title="Empty" /></template>',
      `    <template #body><p>${id}</p></template>`,
      '  </UDashboardPanel>',
      '</template>',
      ''
    ].join('\n')
    writeFileSync(join(dir, 'dash', 'FirstPage.vue'), page('first', true))
    writeFileSync(join(dir, 'dash', 'SecondPage.vue'), page('second', true))
    writeFileSync(join(dir, 'dash', 'PlainPage.vue'), page('plain', false))
    writeFileSync(join(dir, 'module.ts'), [
      'import { defineModule } from \'@shadestack/module-sdk/server\'',
      'export default defineModule({ name: \'empty-chunk\', version: \'0.0.1\', shade: \'*\', description: \'Pages that share an empty module\',',
      '  dash: { pages: [',
      '    { path: \'/modules/empty-chunk/first\', file: \'dash/FirstPage.vue\' },',
      '    { path: \'/modules/empty-chunk/second\', file: \'dash/SecondPage.vue\' },',
      '    { path: \'/modules/empty-chunk/plain\', file: \'dash/PlainPage.vue\' }',
      '  ] } })',
      ''
    ].join('\n'))
    const { manifest, files } = await buildModulePackage(dir)
    const chunk = manifest.files.find(ref => ref.path.startsWith('dash-dist/chunks/') && ref.size === 0)
    expect(chunk).toBeDefined()
    expect(files.get(chunk!.path)!.length).toBe(0)
    // The pages import the chunk by path, so it ships in the package: without it the admin cannot load them.
    for (const name of ['FirstPage', 'SecondPage']) {
      expect(files.get(`dash-dist/dash/${name}.mjs`)!.toString('utf8')).toContain(chunk!.path.split('/').pop()!)
    }
    // The transport format carries it too: a zero-byte file's base64 is the empty string, present, not missing.
    const back = fromTransport(JSON.parse(JSON.stringify(transportOf({ manifest, files }))) as ReturnType<typeof transportOf>)
    expect([...back.files.keys()].sort()).toEqual([...files.keys()].sort())
    expect(back.files.get(chunk!.path)!.length).toBe(0)
  })

  it('compiles dashboard widgets, entry panels and settings sections like pages, on the admin’s host (decision 0012)', async () => {
    const slots = fileURLToPath(new URL('../../../test/testing/fixtures/modules/slot-probe', import.meta.url))
    const { manifest, files } = await buildModulePackage(slots)
    const capabilities = manifest.capabilities
    // One module each, sharing chunks of the package's own: nothing else is imported, everything comes from the host.
    for (const name of ['FormPage', 'EveryoneWidget', 'AdminsWidget', 'BrokenWidget', 'FactsPanel', 'BrokenPanel', 'SettingsSection', 'BrokenSettings']) {
      const module = files.get(`dash-dist/dash/${name}.mjs`)!.toString('utf8')
      expect(module, name).toMatch(/export\s*\{\s*[\w$]+ as default\s*\}/)
      for (const [, from] of module.matchAll(/\bfrom\s*["']([^"']+)["']/g)) expect(from, name).toMatch(/^\.\.\/chunks\//)
      expect(module, name).not.toMatch(/\bimport\s*\(/)
    }
    const chunks = [...files.entries()].filter(([path]) => path.startsWith('dash-dist/chunks/')).map(([, content]) => content.toString('utf8')).join('\n')
    expect(chunks).toContain('globalThis.__shadeDash.imports')
    expect(chunks).toContain('globalThis.__shadeDash.resolveComponent')
    // Its forms are the admin's own field components, found by name on the host (DASH_HOST_COMPONENTS).
    expect(files.get('dash-dist/dash/FormPage.mjs')!.toString('utf8')).toContain('"FieldForm"')
    expect(files.get('dash-dist/dash/SettingsSection.mjs')!.toString('utf8')).toContain('"FieldForm"')
    // Admin parts ask nothing: they act in the admin with the editor's own rights, listed for information only
    // (dashPlaces); its session routes are in http, its team roles in teamRoles (module roles).
    expect(Object.keys(capabilities ?? {})).toEqual(['http', 'teamRoles', 'dashPlaces'])
    expect(asksForMore({ http: capabilities!.http, teamRoles: capabilities!.teamRoles }, capabilities!)).toEqual([])
    // Its stylesheet applies inside its own markup only, its responsive classes as in any Tailwind project (decision
    // 0012): `hidden` and `md:block` both under its root, in the admin's utilities layer, the variant after the base.
    const css = files.get('dash-dist/style.css')!.toString('utf8')
    const root = ':where([data-shade-module=slot-probe])'
    const hidden = css.indexOf(`${root} .hidden{display:none}`)
    const wide = css.indexOf(`@media (min-width:48rem){${root} .md\\:block{display:block}`)
    expect(hidden).toBeGreaterThan(css.indexOf('@layer utilities{'))
    expect(wide).toBeGreaterThan(hidden)
    // Its unscoped style for body is the module's markup's only.
    expect(css).toContain(`${root} body{letter-spacing:3px}`)
    expect(css).not.toMatch(/(^|[{}])body\{/)
  })

  it('builds Tailwind’s own keyframes, and refuses a global name of the module’s own without its prefix (decision 0012)', async () => {
    const dir = join(scratch, 'spin-probe')
    mkdirSync(join(dir, 'dash'), { recursive: true })
    const page = (style: string) => writeFileSync(join(dir, 'dash', 'Spin.vue'), `<template><div class="animate-spin shadow-sm">x</div></template>\n<style>\n${style}\n</style>\n`)
    // `@keyframes spin` in the module's <style> would redefine the admin's spinner on every screen.
    page('@keyframes spin { to { opacity: 0 } }')
    await expect(compileDashPages(dir, 'spin-probe', ['dash/Spin.vue'])).rejects.toThrow(/module "spin-probe".*@keyframes spin.*must start with "spin-probe-"/)
    page('@font-face { font-family: "Public Sans"; src: url(x.woff2) }')
    await expect(compileDashPages(dir, 'spin-probe', ['dash/Spin.vue'])).rejects.toThrow(/module "spin-probe".*font family "Public Sans"/)
    // Its own name, with the prefix, builds; so do Tailwind's `animate-spin` and `shadow-sm`, whose `@keyframes spin`
    // and `@property --tw-shadow` are the admin's own.
    page('@keyframes spin-probe-spin { to { opacity: 0 } }\n.slow { animation: 3s spin-probe-spin }')
    const css = (await compileDashPages(dir, 'spin-probe', ['dash/Spin.vue']))['dash-dist/style.css']!
    expect(css).toMatch(/@keyframes spin\{/)
    expect(css).toMatch(/@keyframes spin-probe-spin\{/)
    expect(css).toContain('@property --tw-shadow')
    expect(css).toContain(':where([data-shade-module=spin-probe]) .animate-spin{animation:')
    expect(css).toContain(':where([data-shade-module=spin-probe]) .slow{animation:3s spin-probe-spin}')
  })

  it('warns, naming the module, about each deprecated name it uses: of the SDK, the manifest and the admin host (decision 0012)', async () => {
    const deprecated = (since: string, use?: string) => ({ since: '0.1.0', kind: 'value', deprecated: { in: since, ...(use ? { use } : {}) } })
    const contract = {
      entries: {
        '@shadestack/module-sdk/server': { assertCan: deprecated('0.1.0', 'assertPermission'), assertPermission: { since: '0.1.0', kind: 'value' }, listEntries: deprecated('0.1.0') },
        'manifest': { permissions: { ...deprecated('0.1.0'), kind: 'part' } },
        'admin host imports': { useToast: { ...deprecated('0.1.0', 'useNotice'), kind: 'import' }, useNotice: { since: '0.1.0', kind: 'import' }, useOverlay: { ...deprecated('0.1.0'), kind: 'import' } }
      },
      releases: {}
    }
    const warnings: string[] = []
    await buildModulePackage(probe, { contract, onWarning: message => warnings.push(message) })
    expect(warnings).toEqual([
      'The dev-probe module uses the manifest part "permissions", deprecated since SHADE 0.1.0. It keeps working until at least SHADE 0.2.0.',
      'The dev-probe module uses assertCan from @shadestack/module-sdk/server, deprecated since SHADE 0.1.0; use assertPermission instead. It keeps working until at least SHADE 0.2.0.',
      'The dev-probe module uses useToast from admin host imports, deprecated since SHADE 0.1.0; use useNotice instead. It keeps working until at least SHADE 0.2.0.'
    ])
    // SHADE's own contract deprecates nothing yet: no warnings.
    const none: string[] = []
    await buildModulePackage(probe, { onWarning: message => none.push(message) })
    expect(none).toEqual([])
  })

  it('gives a notice, naming the module, of the experimental manifest parts it uses (decision 0012 point 6)', async () => {
    const plugin = await loadModuleManifest(probe)
    const [part] = Object.keys(plugin).filter(key => !['name', 'version', 'description', 'shade'].includes(key))
    const contract = { entries: { manifest: { [part!]: { since: '0.1.0', kind: 'part', experimental: true as const } } }, releases: {} }
    const notices: string[] = []
    await buildModulePackage(probe, { contract, onNotice: message => notices.push(message) })
    expect(notices).toEqual([`The dev-probe module uses the experimental manifest part "${part}". It may change in a minor version of SHADE.`])
  })

  it('writes the modules it builds on into the package, covered by its signature (decision 0012)', async () => {
    const dir = join(scratch, 'reader')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'module.ts'), [
      'import { defineModule } from \'@shadestack/module-sdk/server\'',
      'export default defineModule({ name: \'reader\', version: \'0.1.0\', shade: \'*\', description: \'Builds on the shelf\', requires: { shelf: \'^1.2.0\' } })',
      ''
    ].join('\n'))
    const { manifest: pkg } = await buildModulePackage(dir)
    expect(pkg.requires).toEqual({ shelf: '^1.2.0' })
    const keys = generateModuleKeys()
    const trusted = [{ name: 'rg-digital', publicKey: keys.publicKey }]
    const signed = signModulePackage(pkg, keys.privateKeyPem, 'rg-digital')
    expect(() => signatureOf({ ...signed, requires: { shelf: '*' } } as unknown as Record<string, unknown>, trusted)).toThrow(/changed after it was signed/)
    // A module that builds on none has no list.
    expect('requires' in (await buildModulePackage(probe)).manifest).toBe(false)
  })

  it('writes the data migrations it must find done into the package, covered by its signature (decision 0002 point 9.2)', async () => {
    const dir = join(scratch, 'contracting')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'module.ts'), [
      'import { defineModule } from \'@shadestack/module-sdk/server\'',
      'export default defineModule({ name: \'contracting\', version: \'2.0.0\', shade: \'*\', description: \'Removes what prices copied\', contractAfter: { prices: 2 } })',
      ''
    ].join('\n'))
    const { manifest: pkg } = await buildModulePackage(dir)
    expect(pkg.contractAfter).toEqual({ prices: 2 })
    const keys = generateModuleKeys()
    const signed = signModulePackage(pkg, keys.privateKeyPem, 'rg-digital')
    expect(() => signatureOf({ ...signed, contractAfter: {} } as unknown as Record<string, unknown>, [{ name: 'rg-digital', publicKey: keys.publicKey }])).toThrow(/changed after it was signed/)
    expect('contractAfter' in (await buildModulePackage(probe)).manifest).toBe(false)
  })

  it('refuses a module that does not say which SHADE versions it works with', async () => {
    const folder = join(scratch, 'no-range')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'module.ts'), 'export default { name: \'no-range\', version: \'1.0.0\', description: \'x\' }\n')
    await expect(buildModulePackage(folder)).rejects.toThrow(/"no-range" must say which SHADE versions it works with/)
  })

  it('signs a package so an instance trusting the key accepts it, and refuses it once changed', async () => {
    const keys = generateModuleKeys()
    const { manifest } = await buildModulePackage(probe)
    const signed = signModulePackage(manifest, keys.privateKeyPem, 'rg-digital')
    const trusted = [{ name: 'rg-digital', publicKey: keys.publicKey }]
    expect(signatureOf(signed as unknown as Record<string, unknown>, trusted)).toEqual({ status: 'trusted', key: 'rg-digital' })
    // Format 3: the signature covers the manifest, which names each file's hash. Changing a hash invalidates it.
    const changed = { ...signed, files: signed.files.map(ref => ref.path === 'module.mjs' ? { ...ref, hash: '0'.repeat(64) } : ref) }
    expect(() => signatureOf(changed as unknown as Record<string, unknown>, trusted)).toThrow(/changed after it was signed/)
  })
}, 60_000)
