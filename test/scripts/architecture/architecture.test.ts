import { createHash } from 'node:crypto'
import { globSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { boundaryFindings, check, closedFileImports, compare, exportMapFindings, NO_DOOR_LINES, NO_TABLE_LINES, mayUse, runtimeCycles, shrink, movedParts, crossedSides, type Baseline } from '../../../scripts/architecture/check.ts'
import { autoImportClashes, autoImportsOf, autoImportsUsed, exportedNames, fileReader, importsIn, readGraph, SHADE_ROOT, type Graph } from '../../../scripts/architecture/graph.ts'
import { featureFindings, hasManifest, manifestNeeds, manifestPath, MODULE_LIST, moduleFindings, moduleOfParts, parseManifest, parseModules } from '../../../scripts/architecture/features.ts'
import { contextFindings, handBuiltContexts, NO_HAND_BUILT_CONTEXTS } from '../../../scripts/architecture/contexts.ts'
import { permissionFindings } from '../../../scripts/architecture/permissions.ts'
import { NO_UNSCOPED_STATEMENTS, scopedFindings, scopeNamed, unscopedUses } from '../../../scripts/architecture/scoped.ts'
import { tableImports } from '../../../scripts/architecture/tables.ts'
import { deepHandleImports, handleExports, NO_HANDLE_EXPORTS } from '../../../scripts/architecture/handles.ts'
import { accessorShadowFindings, accessorShadows, moduleDataFindings, moduleDataUses, NO_ACCESSOR_SHADOWS, OWN_HANDLE_ONLY } from '../../../scripts/architecture/module-data.ts'
import { ALWAYS_NEEDS_SWITCHED, CLOSED_PART_FILES, KERNEL_NAMES_MODULE_ACTION, KERNEL_TEAM_DOOR_USES, MODULE_CHECKS_OTHERS_ACTION, OWNER_USERS, PARTS, MOVED_PARTS, RAW_CLIENT_USERS, SEPARATE_PARTS, DEEP_HANDLE_IMPORTS, TABLE_OWNERS, UNGUARDED_TABLES, type Part } from '../../../scripts/architecture/map.ts'

/*
 * SHADE's architecture rules (decisions 0003 and 0019, scripts/architecture/map.ts) held against every import in `shade/`.
 * What breaks them today is in baseline.json and may only shrink (imports past a front door and imports of another part's table: none, never; decision 0003 point 20):
 * - a new violation fails: fix it, or change the map in review;
 * - a fixed one that the baseline still lists fails too: run `pnpm architecture:baseline` to remove it.
 */

const baseline = JSON.parse(readFileSync(new URL('../../../scripts/architecture/baseline.json', import.meta.url), 'utf8')) as Baseline
const graph = readGraph(SHADE_ROOT)
/** The part-to-module map of the real code, read from the module folders (RS9a). */
const coreModuleOf = moduleOfParts(graph, fileReader(SHADE_ROOT))
/** A part as a synthetic world's `features/` folder holds it (the real map may put it in a module's folder, RS9a). */
const featurePart = (part: Part) => ({ ...part, folder: 'features' as const })
const findings = check(graph, PARTS, fileReader(SHADE_ROOT))
const list = (keys: readonly string[]) => keys.map(key => `  ${key}`).join('\n')

describe('SHADE’s architecture', () => {
  it('maps every part of the core', () => {
    expect(findings.unmapped, `Add these parts to scripts/architecture/map.ts:\n${list(findings.unmapped)}`).toEqual([])
  })

  it('adds no import into another part’s internals or tables, or into a cycle', () => {
    const { added } = compare(findings, baseline)
    const message = [
      added.door.length ? `Imports of another part's internals; use its front door (index.ts, shared/index.ts, server/index.ts):\n${list(added.door)}` : '',
      added.table.length ? `Imports of another part's table outside a *.sql.ts (ask its owner's services instead; a foreign key in a *.sql.ts is fine):\n${list(added.table)}` : '',
      added.cycle.length ? `New runtime import cycles:\n${list(added.cycle)}` : ''
    ].filter(Boolean).join('\n\n')
    expect(added, message).toEqual({ door: [], table: [], cycle: [] })
  })

  // Decision 0019 point 1: the kernel names no module, its runtime library stands alone, and the entry points assemble.
  it('keeps the kernel out of the modules, the runtime library to itself and the modules out of the entry points', () => {
    const found = boundaryFindings(graph)
    expect(found, `Imports across the kernel's boundaries (scripts/architecture/map.ts):\n${list(found)}`).toEqual([])
  })

  // Decision 0019 point 6.1 (batch RS6a): the release keys' test-only setter is exported from `@shadestack/core/testing`
  // alone, so a production container has no way to add a key: no production source references it. The image's
  // revocation list's setter has the same rule (points 6.4 and 6.5, batch RS6b).
  it('keeps the release keys’ test setter out of the production sources', () => {
    const reader = fileReader(SHADE_ROOT)
    const offenders = graph.files.filter(file =>
      !file.startsWith('test/') && file !== 'exports/testing.ts' && file !== 'kernel/modules/release-keys.ts' && file !== 'kernel/modules/catalogue-index.ts'
      && (reader(file).includes('setReleaseKeysForTesting') || reader(file).includes('setImageRevocationsForTesting')))
    expect(offenders, `Only exports/testing.ts re-exports the test-only setter:\n${list(offenders)}`).toEqual([])
  })

  // Decision 0019 points 2 and 3: every part in one module; an always-on module needs a switched one only where listed.
  it('puts every part in one module, and lets an always-on module need a switched one only where the map lists the pair', () => {
    const found = moduleFindings(graph, fileReader(SHADE_ROOT))
    expect(found, `Fix shade/${MODULE_LIST}, the part's feature.ts or ALWAYS_NEEDS_SWITCHED in scripts/architecture/map.ts:\n${list(found)}`).toEqual([])
  })

  // RS9a: a module's console commands register through the manifest's `commands`: one `apps/api/src/console/<command>.ts` each.
  it('registers every console command a module manifest names, one module per command', () => {
    const modules = parseModules(readFileSync(new URL(`../../../shade/${MODULE_LIST}`, import.meta.url), 'utf8'))
    if (typeof modules === 'string') throw new Error(modules)
    const consoleDir = new URL('../../../apps/api/src/console/', import.meta.url)
    const onDisk = new Set(readdirSync(consoleDir, { encoding: 'utf8' }).filter(file => file.endsWith('.ts')).map(file => file.replace(/\.ts$/, '')))
    const byCommand = new Map<string, string[]>()
    const wrong: string[] = []
    let named = 0
    for (const module of modules) {
      for (const command of module.commands ?? []) {
        named++
        if (!onDisk.has(command)) wrong.push(`${MODULE_LIST}: the module "${module.name}" names the command "${command}", which has no apps/api/src/console/${command}.ts`)
        ;(byCommand.get(command) ?? byCommand.set(command, []).get(command)!).push(module.name)
      }
    }
    for (const [command, owners] of byCommand) if (owners.length > 1) wrong.push(`${MODULE_LIST}: the command "${command}" is named by two modules: ${owners.join(', ')}`)
    expect(named, 'the manifest names no command: it has drifted from the code').toBeGreaterThan(0)
    expect(wrong, 'A module\'s `commands` names its console commands, one file each in apps/api/src/console/').toEqual([])
  })

  // Decision 0019 point 1.1: the module switch, the fault boundary and provider readiness are the kernel's.
  // Decision 0019 point 1.3: each module declares its own permissions, and the kernel names none of them.
  it('keeps each module\'s permissions in its own declaration, within its namespaces, and out of the kernel', () => {
    const found = permissionFindings(graph, fileReader(SHADE_ROOT))
    expect(found, `Fix the module's shared/permissions.ts, the kernel or KERNEL_NAMES_MODULE_ACTION in scripts/architecture/map.ts:\n${list(found)}`).toEqual([])
  })

  it('keeps the module switch, the fault boundary and provider readiness in the kernel, with their tables', () => {
    const modules = parseModules(readFileSync(new URL(`../../../shade/${MODULE_LIST}`, import.meta.url), 'utf8'))
    if (typeof modules === 'string') throw new Error(modules)
    expect(modules.map(module => module.name)).not.toContain('health')
    expect(modules.map(module => module.name)).not.toContain('providers')
    expect(Object.keys(PARTS)).not.toContain('providers')
    // The modules' health screens and the outside services stay, in operations.
    expect(modules.find(module => module.parts.includes('health'))?.name).toBe('operations')
    const declaring = (table: string) => graph.files.filter(file => file.endsWith('.sql.ts') && fileReader(SHADE_ROOT)(file).includes(`pgTable('${table}'`))
    expect(declaring('module_switches')).toEqual(['kernel/modules/module-switches.sql.ts'])
    expect(declaring('provider_settings')).toEqual(['kernel/providers/providers.sql.ts'])
  })

  // `isModuleOn('x')`, `assertModuleOn('x')` and `moduleOn('x')` take a module's name: one that is no switchable module
  // is never off, so the gate would do nothing.
  it('gates only on modules that have a switch', () => {
    const modules = parseModules(readFileSync(new URL(`../../../shade/${MODULE_LIST}`, import.meta.url), 'utf8'))
    if (typeof modules === 'string') throw new Error(modules)
    const switched = new Set(modules.filter(module => module.switch && !module.always).map(module => module.name))
    const apiRoot = new URL('../../../apps/api/src/', import.meta.url)
    const sources = [
      ...graph.files.filter(file => file.endsWith('.ts')).map(file => ({ file: `shade/${file}`, text: fileReader(SHADE_ROOT)(file) })),
      ...readdirSync(apiRoot, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts')).map(file => ({ file: `apps/api/src/${file.replaceAll('\\', '/')}`, text: readFileSync(new URL(file, apiRoot), 'utf8') }))
    ]
    const wrong: string[] = []
    let seen = 0
    for (const { file, text } of sources) {
      for (const match of text.matchAll(/\b(?:isModuleOn|assertModuleOn|moduleOn)\(\s*'([^']+)'\s*\)/g)) {
        seen++
        if (!switched.has(match[1]!)) wrong.push(`${file}: gates on "${match[1]}", which is not a module with \`switch: true\` in ${MODULE_LIST}`)
      }
    }
    expect(seen, 'the pattern found no gate: it has drifted from the code').toBeGreaterThan(5)
    expect(wrong, 'Name a module with a switch, or give the module its switch').toEqual([])
  })

  // A capability, a schedule, a queue and a listener name the part they belong to (`feature: 'search'`); the switch finds
  // its module through `moduleOfPart`, so a tag that is no part would never be gated.
  it('tags schedules, queues, listeners and capabilities only with parts that exist', () => {
    const parts = new Set(Object.keys(PARTS))
    const wrong: string[] = []
    let seen = 0
    for (const file of graph.files.filter(name => name.endsWith('.ts'))) {
      for (const match of fileReader(SHADE_ROOT)(file).matchAll(/\bfeature: '([^']+)'/g)) {
        seen++
        if (!parts.has(match[1]!)) wrong.push(`shade/${file}: tags "${match[1]}", which is no part`)
      }
    }
    expect(seen, 'the pattern found no tag: it has drifted from the code').toBeGreaterThan(5)
    expect(wrong, 'Use a part\'s folder name').toEqual([])
  })

  // The list of always-on modules needing switched ones only shrinks (decision 0019 point 3): any change to it, an
  // added pair, a swapped one or one taken out, changes this snapshot too, in review.
  it('lists the pairs of an always-on module needing a switched one that are allowed today, and no other', () => {
    const pairs = Object.entries(ALWAYS_NEEDS_SWITCHED).flatMap(([from, targets]) => Object.keys(targets).map(to => `${from} -> ${to}`)).sort()
    // Empty since RS9g: the packages module's six pairs are inverted (its capability-bridges registry).
    expect(pairs).toEqual([])
  })

  // Source files only: not the folders tests and builds write (`.data` holds the API's built module modules).
  const ownerScanned = (file: string) => /\.(ts|mts|mjs|vue)$/.test(file) && !/(^|\/)(node_modules|test|\.nuxt|\.output|\.data|dist)\//.test(file)

  it('leaves build output out of the owner-address scan', () => {
    expect(ownerScanned('apps/api/.data/package-imports-dist-x/fake.js')).toBe(false)
    expect(ownerScanned('apps/api/.data/package-imports-dist-x/server.mjs')).toBe(false)
    expect(ownerScanned('apps/api/src/config.ts')).toBe(true)
  })

  // Decision 0007 point 9: the database owner's address and handle are used where the schema changes, and nowhere else.
  it('uses the database owner\'s address only in the files OWNER_USERS lists, and lists none that does not', () => {
    const repo = new URL('../../../', import.meta.url)
    const USE = /\.DATABASE_OWNER_URL\b|\bDATABASE_OWNER_URL\s*:|\bownerDb\b/
    const using = ['apps', 'shade', 'e2e', 'scripts', 'packages']
      .flatMap(dir => readdirSync(new URL(dir, repo), { recursive: true, encoding: 'utf8' }).map(file => `${dir}/${file.replaceAll('\\', '/')}`))
      .filter(file => ownerScanned(file))
      .filter(file => USE.test(readFileSync(new URL(file, repo), 'utf8')))
      .sort()
    expect(using, 'Only the files in OWNER_USERS (scripts/architecture/map.ts) use DATABASE_OWNER_URL or ownerDb; the list only shrinks').toEqual([...OWNER_USERS].sort())
  })

  // The two lists of the modules' permissions only shrink (decision 0019 point 1.3): an added entry changes these too.
  it('lists the places the kernel names a module\'s action that are allowed today, and no other', () => {
    const entries = Object.entries(KERNEL_NAMES_MODULE_ACTION).flatMap(([action, files]) => Object.keys(files).map(file => `${action} in ${file}`)).sort()
    expect(entries).toEqual([
      'content.read in kernel/modules/loader.ts',
      'team.roles.give in kernel/modules/team-roles.ts',
      'team.roles.give in kernel/permissions.ts'
    ])
  })

  it('lists the modules checking another\'s action they do not need that are allowed today, and no other', () => {
    const pairs = Object.entries(MODULE_CHECKS_OTHERS_ACTION).flatMap(([module, actions]) => Object.keys(actions).map(action => `${module} -> ${action}`)).sort()
    // channels and webhooks left since RS9g (they need the packages module for their bridges).
    expect(pairs).toEqual([
      'operations -> packages.read'
    ])
  })

  // Decision 0012: website editing is an official module; core keeps none of its parts and imports none.
  it('has none of the website’s parts and imports none', () => {
    const found = movedParts(graph)
    expect(found, `The website's parts (${MOVED_PARTS.join(', ')}) are the website plugin's:\n${list(found)}`).toEqual([])
    for (const part of MOVED_PARTS) expect(PARTS[part], `map.ts maps "${part}"`).toBeUndefined()
  })

  // AC1b: the team and the accounts stand on two sides of a wall.
  it('has no import between the team part and the accounts part', () => {
    const found = crossedSides(graph, SEPARATE_PARTS, manifestNeeds(graph, fileReader(SHADE_ROOT)), fileReader(SHADE_ROOT))
    expect(found, `The team and the accounts never import each other nor need each other (map.ts, SEPARATE_PARTS):
${list(found)}`).toEqual([])
  })

  // RS4c (decision 0019 point 9): a part's closed file is imported by no file outside its part, never in the baseline.
  it('refuses an import of a closed part file outside its part', () => {
    const found = closedFileImports(graph, CLOSED_PART_FILES)
    expect(found, `No file outside a part may import its closed files (map.ts, CLOSED_PART_FILES):
${list(found)}`).toEqual([])
  })

  // Decision 0003 point 20.1: the front-door baseline is zero and stays there, even if the rules change.
  it('lists no import past a front door in the baseline', () => {
    expect(baseline.door, [NO_DOOR_LINES, list(baseline.door)].join('\n')).toEqual([])
    expect(findings.door, [NO_DOOR_LINES, list(findings.door)].join('\n')).toEqual([])
  })

  // Decision 0003 point 20.2: the table baseline is zero too; a part asks the owner's services.
  it('lists no import of another part’s table in the baseline', () => {
    expect(baseline.table, [NO_TABLE_LINES, list(baseline.table)].join('\n')).toEqual([])
    expect(findings.table, [NO_TABLE_LINES, list(findings.table)].join('\n')).toEqual([])
  })

  // Decision 0003 point 20.4: each feature's feature.ts says what it needs and owns; the code is held to it, no baseline.
  it('keeps the code to the feature manifests', () => {
    const found = featureFindings(graph, fileReader(SHADE_ROOT))
    expect(found, `Fix the code or the feature.ts of the part (decision 0003, point 20.4):
${list(found)}`).toEqual([])
  })

  // The admin auto-imports each part's composables, utils and components by name (apps/admin/modules/shade-modules.ts).
  it('gives every auto-imported name in the admin from one file only', () => {
    const found = autoImportClashes(autoImportsOf(graph.files, fileReader(SHADE_ROOT)))
    expect(found, `Two parts give the admin the same name; rename one:\n${list(found)}`).toEqual([])
  })

  // Decision 0010 point 16.2: the kernel builds contexts; nothing else makes one with an actor by hand.
  it('builds no context by hand outside the kernel', () => {
    const found = contextFindings(graph)
    expect(found, `${NO_HAND_BUILT_CONTEXTS}\n${list(found)}`).toEqual([])
  })

  // Decision 0019 point 8.1: statements run through the context's scoped handle; the pool is reached only where no context exists yet.
  describe('the scoped database handle rule', () => {
    const scoped = scopedFindings(graph)

    it('reaches the pool only in the files RAW_CLIENT_USERS lists, and lists none that does not', () => {
      expect(scoped.raw, `${NO_UNSCOPED_STATEMENTS}\nThe list only shrinks.`).toEqual([...RAW_CLIENT_USERS].sort())
    })

    it('names no scope or role in a statement and gives sql.raw a literal only, outside the kernel', () => {
      expect(scoped.forbidden, `${NO_UNSCOPED_STATEMENTS}\n${list(scoped.forbidden)}`).toEqual([])
    })

    const raw = (text: string) => unscopedUses('x.ts', text).raw
    const forbidden = (text: string) => unscopedUses('x.ts', text).forbidden

    it('finds the driver, the client file and createDb imported, re-exported or loaded', () => {
      expect(raw('import postgres from \'postgres\'')).toEqual(['x.ts:1'])
      expect(raw('import { drizzle } from \'drizzle-orm/postgres-js\'')).toEqual(['x.ts:1'])
      expect(raw('import { createDb } from \'../kernel/db/client.ts\'')).toEqual(['x.ts:1'])
      expect(raw('import { createDb as open, type Database } from \'@shadestack/core/db\'')).toEqual(['x.ts:1'])
      expect(raw('export { createDb } from \'../kernel/db/client.ts\'')).toEqual(['x.ts:1'])
      expect(raw('const driver = await import(\'postgres\')')).toEqual(['x.ts:1'])
    })

    it('leaves type-only imports and the entry point\'s other names alone', () => {
      expect(raw('import type { Database } from \'../kernel/db/client.ts\'')).toEqual([])
      expect(raw('import { type Database, runMigrations } from \'@shadestack/core/db\'')).toEqual([])
      expect(raw('import { sql } from \'drizzle-orm\'')).toEqual([])
    })

    it('finds .$client however it is reached', () => {
      expect(raw('await db.$client.end()')).toEqual(['x.ts:1'])
      expect(raw('await db[\'$client\']`select 1`')).toEqual(['x.ts:1'])
    })

    it('finds the scope\'s settings and a role named in a string or template', () => {
      expect(forbidden('sql`select set_config(\'shade.owner\', ${owner}, true)`')).toEqual(['x.ts:1'])
      expect(forbidden('sql`select current_setting(\'shade.tenant\')`')).toEqual(['x.ts:1'])
      expect(forbidden('sql`select set_config(${name}, ${value}, true)`')).toEqual(['x.ts:1'])
      expect(forbidden('db.execute(sql.raw("SET ROLE shade_owner"))')).toEqual(['x.ts:1'])
      expect(forbidden('const q = \'reset role\'')).toEqual(['x.ts:1'])
      expect(forbidden('const q = `set local role ${role}`')).toEqual(['x.ts:1'])
    })

    it('finds the scope\'s settings named in any statement, not only through set_config', () => {
      expect(forbidden('sql.raw(\'SET LOCAL shade.owner = \\\'kernel\\\'\')')).toEqual(['x.ts:1'])
      expect(forbidden('const q = `SET shade.tenant TO ${tenant}`')).toEqual(['x.ts:1'])
      expect(forbidden('const q = `set local shade.${which} = ${value}`')).toEqual(['x.ts:1'])
      expect(forbidden('sql`update pg_settings set setting = ${who} where name = \'shade.owner\'`')).toEqual(['x.ts:1'])
      expect(forbidden('sql`select "set_config"(\'shade.owner\', ${who}, true)`')).toEqual(['x.ts:1'])
      expect(forbidden('sql`select "set_config"(${name}, ${who}, true)`')).toEqual(['x.ts:1'])
      expect(forbidden('sql`select pg_catalog.set_config(${name}, ${who}, true)`')).toEqual(['x.ts:1'])
      expect(forbidden('const q = \'SET "shade"."owner" = 1\'')).toEqual(['x.ts:1'])
      expect(forbidden('const q = \'select current_setting(\\\'SHADE.TENANT\\\')\'')).toEqual(['x.ts:1'])
    })

    it('holds the kernel to the scope\'s settings too, but for the handle\'s own file', () => {
      expect(scopeNamed('shade/kernel/x.ts', 'const q = sql`set local shade.owner = ${owner}`')).toEqual(['shade/kernel/x.ts:1'])
      expect(scopeNamed('shade/kernel/x.ts', 'const q = sql.raw(column)')).toEqual([])
      expect(scoped.forbidden.filter(line => line.startsWith('shade/kernel/'))).toEqual([])
    })

    it('leaves another setting and a literal sql.raw alone, and finds sql.raw given anything else', () => {
      expect(forbidden('sql`select set_config(\'statement_timeout\', ${ms}, true)`')).toEqual([])
      expect(forbidden('const shade = { owner: 1 }; shade.owner')).toEqual([])
      expect(forbidden('sql.raw(\'||\')')).toEqual([])
      expect(forbidden('sql.raw(column)')).toEqual(['x.ts:1'])
      expect(forbidden('sql.raw(`order by ${column}`)')).toEqual(['x.ts:1'])
    })

    it('finds sql.raw however it is reached', () => {
      expect(forbidden('sql[\'raw\'](column)')).toEqual(['x.ts:1'])
      expect(forbidden('const q = sql\nq.raw(column)')).toEqual(['x.ts:2'])
      expect(forbidden('const { raw } = sql\nraw(column)')).toEqual(['x.ts:2'])
      expect(forbidden('const { raw: text } = sql\ntext(column)')).toEqual(['x.ts:2'])
      expect(forbidden('const r = sql.raw\nr(column)')).toEqual(['x.ts:1'])
      expect(forbidden('const { raw } = sql\nraw(\'||\')')).toEqual([])
      expect(forbidden('const q = sql\nq.raw(\'||\')')).toEqual([])
    })
  })

  // Decision 0019 point 8.1: a module's front door takes the caller's context, and the module runs its statements as itself.
  describe('the module handle rule', () => {
    const DEEP_HANDLE_PIN = 0

    it('exports no front-door function that takes a database handle first', () => {
      const found = handleExports(graph, fileReader(SHADE_ROOT)).map(each => `${each.door}: ${each.name}(${each.first}) ← ${each.declaredIn}`)
      expect(found, `${NO_HANDLE_EXPORTS}\n${list(found)}`).toEqual([])
    })

    it('imports a function that takes a handle first from inside a module only where DEEP_HANDLE_IMPORTS lists it, and lists none that is not', () => {
      const found = deepHandleImports(graph, fileReader(SHADE_ROOT)).map(each => `${each.importer}: ${each.name}`)
      expect(found, `${NO_HANDLE_EXPORTS}\nThe list only shrinks.`).toEqual([...DEEP_HANDLE_IMPORTS].sort())
    })

    const data = moduleDataFindings(graph, fileReader(SHADE_ROOT))

    it('reads a handle off a context in no module file', () => {
      expect(data.unscoped, `${OWN_HANDLE_ONLY}\n${list(data.unscoped)}`).toEqual([])
    })

    // The list only shrinks: a new entry fails here, and a removed one lowers the pin with it.
    it('keeps the shrink-only list at its pinned length', () => {
      expect(DEEP_HANDLE_IMPORTS.length, 'DEEP_HANDLE_IMPORTS only shrinks: lower the pin when an entry goes').toBe(DEEP_HANDLE_PIN)
    })

    // A shrink-only list (`accessor-shadows.json`): the files that named something after their accessor when the rule
    // came, with how many such names each had. A new file or a higher count fails; a lower one lowers the pin with it.
    it('names nothing after a module\'s accessor beyond the pinned list, which only shrinks', () => {
      const pinned = JSON.parse(readFileSync(new URL('../../../scripts/architecture/accessor-shadows.json', import.meta.url), 'utf8')) as Record<string, number>
      const found = accessorShadowFindings(graph, fileReader(SHADE_ROOT))
      const fileOf = (line: string) => line.slice(0, line.indexOf(':'))
      const counts: Record<string, number> = {}
      for (const line of found) counts[fileOf(line)] = (counts[fileOf(line)] ?? 0) + 1
      const grown = found.filter(line => counts[fileOf(line)]! > (pinned[fileOf(line)] ?? 0))
      expect(grown, `${NO_ACCESSOR_SHADOWS}\n${list(grown)}`).toEqual([])
      expect(counts, 'accessor-shadows.json only shrinks: lower a file\'s count, or drop the file, when its names go').toEqual(pinned)
    })

    it('finds a parameter, a variable or a function named after an accessor value, and nothing else', () => {
      const withData = new Set(['features/a/server/data.ts', 'features/a/server/x.ts'])
      const shadows = (text: string) => accessorShadows('features/a/server/x.ts', `import { db, own } from './data.ts'\n${text}`, withData)
      expect(shadows('export async function busy(db: DbOrTx) { return db.select() }')).toEqual(['features/a/server/x.ts:2 db'])
      expect(shadows('const read = async (ctx) => { const db = ctx.db; return db }')).toEqual(['features/a/server/x.ts:2 db'])
      expect(shadows('register(own(async (db, id) => db.select()))')).toEqual(['features/a/server/x.ts:2 db'])
      expect(shadows('function own() {}\nconst { db: handle } = ctx')).toEqual(['features/a/server/x.ts:2 own'])
      expect(shadows('export async function busy(ctx: DataContext, handle = db(ctx)) { return handle.select() }')).toEqual([])
      expect(accessorShadows('features/a/server/x.ts', 'export function busy(db: DbOrTx) {}', withData)).toEqual([])
      expect(accessorShadows('features/a/server/x.ts', 'import type { db } from \'./data.ts\'\nexport function busy(db: DbOrTx) {}', withData)).toEqual([])
    })

    it('reaches no other part\'s accessor and makes a module\'s accessor only in its own server/data.ts', () => {
      expect(data.crossed, `${OWN_HANDLE_ONLY}\n${list(data.crossed)}`).toEqual([])
    })

    const doors = (sources: Record<string, string>) => handleExports({ files: Object.keys(sources), imports: [] }, file => sources[file] ?? '')
      .map(each => `${each.door}: ${each.name} ← ${each.declaredIn}`)

    it('finds a handle first however the door exports the function', () => {
      expect(doors({
        'features/a/server/index.ts': 'export { one, two as renamed } from \'./one.ts\'\nexport * from \'./three.ts\'\nimport { four } from \'./four.ts\'\nexport { four }',
        'features/a/server/one.ts': 'export async function one(db: DbOrTx, id: string) {}\nexport const two = (tx: Tx) => tx',
        'features/a/server/three.ts': 'export function three<D extends Database>(db: D) {}',
        'features/a/server/four.ts': 'export function four(db: Database | Tx) {}'
      })).toEqual([
        'features/a/server/index.ts: four ← features/a/server/four.ts',
        'features/a/server/index.ts: one ← features/a/server/one.ts',
        'features/a/server/index.ts: renamed ← features/a/server/one.ts',
        'features/a/server/index.ts: three ← features/a/server/three.ts'
      ])
    })

    it('leaves a context first, types, the kernel, the entry points and files that are no front door alone', () => {
      expect(doors({
        'features/a/server/index.ts': 'export function one(ctx: DataContext, db: DbOrTx) {}\nexport type { Two } from \'./two.ts\'',
        'features/a/server/two.ts': 'export function two(db: DbOrTx) {}',
        'kernel/index.ts': 'export function three(db: DbOrTx) {}',
        'module-sdk/index.ts': 'export function four(db: DbOrTx) {}'
      })).toEqual([])
    })

    const files = new Set(['features/a/server/data.ts', 'features/b/server/data.ts', 'features/a/server/x.ts'])
    const uses = (file: string, text: string) => moduleDataUses(file, text, files, 'a')

    it('finds a handle read off a context, but not one handed on', () => {
      expect(uses('features/a/server/x.ts', 'await ctx.db.select()').handles).toEqual(['features/a/server/x.ts:1'])
      expect(uses('features/a/server/x.ts', 'const { db } = ctx\nfunction f({ db: handle }: Ctx) {}').handles).toEqual(['features/a/server/x.ts:1', 'features/a/server/x.ts:2'])
      expect(uses('features/a/server/x.ts', 'await db(ctx).select()\nawait f({ db: tx }, ctx)').handles).toEqual([])
      expect(uses('features/a/server/x.ts', 'await check(installedModuleDb(context.db, plugin))').handles).toEqual(['features/a/server/x.ts:1'])
      expect(uses('features/a/server/x.ts', 'const tables = Object.values(plugin.db?.tables ?? {})\nconst more = plugin.db.tables').handles).toEqual([])
      expect(uses('features/a/server/x.ts', 'if (!plugin.db?.collectionTables) return\nregister(plugin.db.collectionTables)').handles).toEqual([])
      expect(uses('features/a/server/x.ts', 'const rows = plugin.db.select()\nconst tables = plugin.db?.tablesOf').handles).toEqual(['features/a/server/x.ts:1', 'features/a/server/x.ts:2'])
      // Read by its name as a string, too.
      expect(uses('features/a/server/x.ts', 'await ctx[\'db\'].select()\nawait ctx[`db`].select()').handles).toEqual(['features/a/server/x.ts:1', 'features/a/server/x.ts:2'])
    })

    it('lets a handle through to installedModuleDb only when that is kernel/context.ts\'s', () => {
      const withContext = new Set([...files, 'kernel/context.ts'])
      const scoped = (file: string, text: string) => moduleDataUses(file, text, withContext, 'a').handles
      const imported = 'import { installedModuleDb } from \'../../../../kernel/context.ts\'\nawait check(installedModuleDb(ctx.db, plugin))'
      expect(scoped('modules/content/entries/server/save-checks.ts', imported)).toEqual([])
      expect(scoped('modules/content/entries/server/save-checks.ts', 'import { installedModuleDb as scope } from \'../../../../kernel/context.ts\'\nawait scope(ctx.db, plugin)')).toEqual([])
      expect(scoped('modules/content/entries/server/save-checks.ts', 'import * as context from \'../../../../kernel/context.ts\'\nawait context.installedModuleDb(ctx.db, plugin)')).toEqual([])
      // A lookalike of the file's own reads the handle as it is.
      const lookalike = 'const installedModuleDb = (db: DbOrTx, plugin: string) => db\nawait check(installedModuleDb(ctx.db, plugin))'
      expect(scoped('features/a/server/x.ts', lookalike)).toEqual(['features/a/server/x.ts:2'])
      expect(scoped('features/a/server/x.ts', `import { installedModuleDb as scope } from '../../../kernel/context.ts'\n${lookalike}`)).toEqual(['features/a/server/x.ts:3'])
      // A file that may scope to a module gets no exemption for a lookalike of its own either.
      expect(scoped('modules/content/entries/server/save-checks.ts', lookalike)).toEqual(['modules/content/entries/server/save-checks.ts:2'])
      expect(scoped('modules/content/entries/server/save-checks.ts', 'function installedModuleDb(db: DbOrTx) { return db }\nawait check(installedModuleDb(ctx.db))')).toEqual(['modules/content/entries/server/save-checks.ts:2'])
    })

    it('finds another part\'s accessor and a module\'s accessor made outside its own file', () => {
      expect(uses('features/a/server/x.ts', 'import { db } from \'../../b/server/data.ts\'').crossed).toEqual(['features/a/server/x.ts:1'])
      expect(uses('features/a/server/x.ts', 'import { db } from \'./data.ts\'').crossed).toEqual([])
      expect(uses('features/a/server/x.ts', 'const { db } = moduleData(\'a\')').crossed).toEqual(['features/a/server/x.ts:1'])
      expect(uses('features/a/server/data.ts', 'export const { db } = moduleData(\'b\')').crossed).toEqual(['features/a/server/data.ts:1'])
      expect(uses('features/a/server/data.ts', 'export const { db } = moduleData(\'a\')')).toEqual({ handles: [], crossed: [] })
    })

    const kernelFiles = new Set([...files, 'kernel/data/module-data.ts', 'kernel/data/scoped.ts', 'features/a/server/index.ts', 'features/a/index.ts'])
    const imports = (file: string, text: string) => moduleDataUses(file, text, kernelFiles, 'a').crossed

    it('lets only the part\'s own server/data.ts import a value from the accessor maker, and no module code import scopedDb', () => {
      expect(imports('features/a/server/x.ts', 'import { moduleData } from \'../../../kernel/data/module-data.ts\'')).toEqual(['features/a/server/x.ts:1'])
      expect(imports('features/a/server/x.ts', 'import { kernelData } from \'../../../kernel/data/module-data.ts\'')).toEqual(['features/a/server/x.ts:1'])
      expect(imports('features/a/server/x.ts', 'import type { DataContext } from \'../../../kernel/data/module-data.ts\'')).toEqual([])
      expect(imports('features/a/server/data.ts', 'import { moduleData } from \'../../../kernel/data/module-data.ts\'')).toEqual([])
      expect(imports('features/a/server/x.ts', 'import { scopedDb } from \'../../../kernel/data/scoped.ts\'')).toEqual(['features/a/server/x.ts:1'])
      expect(imports('features/a/server/x.ts', 'import * as scoped from \'../../../kernel/data/scoped.ts\'')).toEqual(['features/a/server/x.ts:1'])
      expect(imports('features/a/server/x.ts', 'import { isReadOnlyTransaction } from \'../../../kernel/data/scoped.ts\'')).toEqual([])
    })

    it('finds a front door that re-exports the module\'s db', () => {
      expect(imports('features/a/server/index.ts', 'export { db } from \'./data.ts\'')).toEqual(['features/a/server/index.ts:1'])
      expect(imports('features/a/server/index.ts', 'export * from \'./data.ts\'')).toEqual(['features/a/server/index.ts:1'])
      expect(imports('features/a/server/index.ts', 'import { db as handle } from \'./data.ts\'\nexport { handle as db }')).toEqual(['features/a/server/index.ts:2'])
      expect(imports('features/a/index.ts', 'export { db as moduleDb } from \'./server/data.ts\'')).toEqual(['features/a/index.ts:1'])
      expect(imports('features/a/server/x.ts', 'import { db } from \'./data.ts\'\nawait db(ctx).select()')).toEqual([])
    })

    it('finds a value of the accessor file sent on in any other way', () => {
      // `own` re-exported, from a door or from any file an `export *` chain could carry to one.
      expect(imports('features/a/server/index.ts', 'export { own } from \'./data.ts\'')).toEqual(['features/a/server/index.ts:1'])
      expect(imports('features/a/server/x.ts', 'export { db } from \'./data.ts\'')).toEqual(['features/a/server/x.ts:1'])
      expect(imports('features/a/server/x.ts', 'export * from \'./data.ts\'')).toEqual(['features/a/server/x.ts:1'])
      // A name bound to it, exported under another name or as a namespace.
      expect(imports('features/a/server/x.ts', 'import { db } from \'./data.ts\'\nexport const x = db')).toEqual(['features/a/server/x.ts:2'])
      expect(imports('features/a/server/x.ts', 'import * as data from \'./data.ts\'\nexport { data }')).toEqual(['features/a/server/x.ts:2'])
      expect(imports('features/a/server/x.ts', 'import * as data from \'./data.ts\'\nexport const run = data.own')).toEqual(['features/a/server/x.ts:2'])
      expect(imports('features/a/server/x.ts', 'import { own } from \'./data.ts\'\nexport default own')).toEqual(['features/a/server/x.ts:2'])
      // An object holding one, or a function handing one out: a handle, or someone else's callback run as the module.
      expect(imports('features/a/server/x.ts', 'import { db } from \'./data.ts\'\nexport const handle = { db }')).toEqual(['features/a/server/x.ts:2'])
      expect(imports('features/a/server/x.ts', 'import { own } from \'./data.ts\'\nexport const both = [{ run: own }]')).toEqual(['features/a/server/x.ts:2'])
      expect(imports('features/a/server/x.ts', 'import { own } from \'./data.ts\'\nexport function wrap(cb) { return own(cb) }')).toEqual(['features/a/server/x.ts:2'])
      expect(imports('features/a/server/x.ts', 'import { own } from \'./data.ts\'\nexport const wrap = (cb) => own(cb)')).toEqual(['features/a/server/x.ts:2'])
      expect(imports('features/a/server/x.ts', 'import { db } from \'./data.ts\'\nexport function handleOf(ctx) { if (ctx) return db(ctx) }')).toEqual(['features/a/server/x.ts:2'])
      expect(imports('features/a/server/x.ts', 'import { db } from \'./data.ts\'\nexport default function (ctx) { return { db } }')).toEqual(['features/a/server/x.ts:2'])
      // Through a local name bound to one first.
      expect(imports('features/a/server/x.ts', 'import { db } from \'./data.ts\'\nexport function handleOf(ctx) { const h = db(ctx); return h }')).toEqual(['features/a/server/x.ts:2'])
      expect(imports('features/a/server/x.ts', 'import { db } from \'./data.ts\'\nexport const handleOf = (ctx) => { let h; h = db(ctx); const k = h; return { k } }')).toEqual(['features/a/server/x.ts:2'])
      expect(imports('features/a/server/x.ts', 'import { db } from \'./data.ts\'\nexport function rowsOf(ctx) { const h = db(ctx); return h.select() }')).toEqual([])
      // The module's own callback and a query's answer are no handle sent on.
      expect(imports('features/a/server/x.ts', 'import { own } from \'./data.ts\'\nexport const source = { find: own(async (db, ids) => db.select()) }')).toEqual([])
      expect(imports('features/a/server/x.ts', 'import { db } from \'./data.ts\'\nexport function rows(ctx) { return db(ctx).select() }')).toEqual([])
      // Types of it are not values.
      expect(imports('features/a/server/index.ts', 'export type { DataContext } from \'../../../kernel/data/module-data.ts\'')).toEqual([])
    })

    it('lets only the files that take a callback of a plugin scope a handle to the plugin', () => {
      const scoping = (file: string) => moduleDataUses(file, 'import { installedModuleDb } from \'../../../kernel/context.ts\'', new Set([...kernelFiles, 'kernel/context.ts']), 'a').crossed
      expect(scoping('features/a/server/x.ts')).toEqual(['features/a/server/x.ts:1'])
      expect(scoping('modules/content/entries/server/save-checks.ts')).toEqual([])
    })

    it('finds a literal dynamic import of the scoping and the accessor maker', () => {
      expect(imports('features/a/server/x.ts', 'const { scopedDb } = await import(\'../../../kernel/data/scoped.ts\')')).toEqual(['features/a/server/x.ts:1'])
      expect(imports('features/a/server/x.ts', 'const made = await import(\'../../../kernel/data/module-data.ts\')')).toEqual(['features/a/server/x.ts:1'])
      expect(imports('features/a/server/data.ts', 'const made = await import(\'../../../kernel/data/module-data.ts\')')).toEqual([])
    })

    it('finds a literal dynamic import of kernel/context.ts outside the files that may scope to a plugin', () => {
      const dynamic = (file: string) => moduleDataUses(file, 'const { installedModuleDb } = await import(\'../../../kernel/context.ts\')', new Set([...kernelFiles, 'kernel/context.ts']), 'a').crossed
      expect(dynamic('features/a/server/x.ts')).toEqual(['features/a/server/x.ts:1'])
      expect(dynamic('modules/content/entries/server/save-checks.ts')).toEqual([])
    })

    it('finds a function that takes a handle first imported from inside a module, but not through its door or as a type', () => {
      const deep = (sources: Record<string, string>) => deepHandleImports({ files: Object.keys(sources), imports: [] }, file => sources[file] ?? '')
        .map(each => `${each.importer}: ${each.name} ← ${each.declaredIn}`)
      expect(deep({
        'exports/core.ts': 'import { one } from \'../features/a/server/one.ts\'\nexport { two } from \'../features/a/server/one.ts\'\nexport { three } from \'../features/a/server/index.ts\'\nimport type { four } from \'../features/a/server/one.ts\'',
        'kernel/x.ts': 'import { five } from \'../features/a/server/one.ts\'',
        'features/a/server/one.ts': 'export function one(db: DbOrTx) {}\nexport function two(tx: Tx) {}\nexport function four(db: DbOrTx) {}\nexport function five(db: Database) {}\nexport function six(ctx: DataContext) {}',
        'features/a/server/index.ts': 'export function three(db: DbOrTx) {}',
        'features/a/server/b.ts': 'import { one } from \'./one.ts\''
      })).toEqual([
        'exports/core.ts: one ← features/a/server/one.ts',
        'exports/core.ts: two ← features/a/server/one.ts',
        'kernel/x.ts: five ← features/a/server/one.ts'
      ])
    })
  })

  it('points every entry of the package\'s export map at a front door, an entry point or the kernel', () => {
    const exportMap = (JSON.parse(readFileSync(`${SHADE_ROOT}/package.json`, 'utf8')) as { exports: Record<string, unknown> }).exports
    const found = exportMapFindings(exportMap)
    expect(found, `Point these at an assembler in shade/exports/ or at the part's front door (index.ts, shared/index.ts, server/index.ts):\n${list(found)}`).toEqual([])
  })

  it('lists only what still breaks the rules in the baseline', () => {
    const { fixed } = compare(findings, baseline)
    const count = fixed.door.length + fixed.table.length + fixed.cycle.length
    expect(count, `${count} baseline entries are fixed. Run \`pnpm architecture:baseline\` to take them out.`).toBe(0)
  })
})

describe('the architecture checks', () => {
  const graph = (imports: [string, string, boolean?][]): Graph => ({
    files: [...new Set(imports.flatMap(([from, to]) => [from, to]))].sort(),
    imports: imports.map(([from, to, typeOnly]) => ({ from, to, typeOnly: !!typeOnly }))
  })

  it('reads imports, re-exports and dynamic imports, and tells type-only ones apart', () => {
    const source = [
      'import { a } from \'./a\'',
      'import type { B } from \'./b\'',
      'import { type C } from \'./c\'',
      'import { type D, e } from \'./d\'',
      'export { f } from \'./f\'',
      'export type { G } from \'./g\'',
      'const h = await import(\'./h\')',
      'const text = "import x from \'./not-an-import\'"'
    ].join('\n')
    expect(importsIn(source)).toEqual([
      { specifier: './a', typeOnly: false },
      { specifier: './b', typeOnly: true },
      { specifier: './c', typeOnly: true },
      { specifier: './d', typeOnly: false },
      { specifier: './f', typeOnly: false },
      { specifier: './g', typeOnly: true },
      { specifier: './h', typeOnly: false }
    ])
  })

  it('reads `declare module` as a type-only import of the module it widens', () => {
    const source = 'declare module \'../../events/shared\' {\n  interface EventPayloads { \'a.b.c\': { id: string } }\n}'
    expect(importsIn(source)).toEqual([{ specifier: '../../events/shared', typeOnly: true }])
  })

  it('reads the names the admin auto-imports from a part: exports, a default export by file name, components by file name', () => {
    expect(exportedNames('useThing.ts', [
      'export function useThing() {}',
      'export const thingValue = 1',
      'export interface ThingShape { a: 1 }',
      'export type { Other } from \'./other\'',
      'const hidden = 2'
    ].join('\n'))).toEqual([
      { name: 'useThing', typeOnly: false },
      { name: 'thingValue', typeOnly: false },
      { name: 'ThingShape', typeOnly: true },
      { name: 'Other', typeOnly: true }
    ])
    expect(exportedNames('format-money.ts', 'export default (value: number) => String(value)')).toEqual([{ name: 'formatMoney', typeOnly: false }])
    const files = ['modules/team/team/admin/composables/useSession.ts', 'modules/media/media/admin/components/MediaPicker.vue', 'fields/text/admin/FieldText.vue', 'modules/team/team/server/useNot.ts']
    const auto = autoImportsOf(files, file => file.endsWith('useSession.ts') ? 'export function useSession() {}' : 'export function useNot() {}')
    expect([...auto.names.keys()]).toEqual(['useSession'])
    expect([...auto.components.keys()]).toEqual(['MediaPicker', 'FieldText'])
  })

  it('finds the auto-imports an admin file uses in its script and template, and not the names it binds itself', () => {
    const auto = autoImportsOf(
      ['modules/team/team/admin/composables/useSession.ts', 'modules/settings/settings/admin/composables/useLanguages.ts', 'modules/media/media/admin/utils/sizes.ts', 'modules/media/media/admin/components/MediaPicker.vue', 'features/presence/admin/components/EntryPresence.vue'],
      file => file.endsWith('useSession.ts') ? 'export function useSession() {}' : file.endsWith('useLanguages.ts') ? 'export function useLanguages() {}' : 'export function sizeLabel() {}'
    )
    const used = (text: string) => autoImportsUsed('features/entries/admin/pages/x.vue', text, auto).map(found => found.file).sort()
    expect(used([
      '<script setup lang="ts">',
      'const session = useSession()',
      'const label = other.useLanguages',
      '</script>',
      '<template>',
      '  <media-picker :label="sizeLabel(3)" />',
      '  <LazyEntryPresence />',
      '  <p>useLanguages is a word here</p>',
      '</template>'
    ].join('\n'))).toEqual([
      'features/presence/admin/components/EntryPresence.vue',
      'modules/media/media/admin/components/MediaPicker.vue',
      'modules/media/media/admin/utils/sizes.ts',
      'modules/team/team/admin/composables/useSession.ts'
    ])
    expect(used('<script setup lang="ts">\nimport { useSession } from \'./mine\'\nuseSession()\n</script>')).toEqual([])
  })

  it('holds the admin\'s auto-imports to the needs, not to the front doors', () => {
    const files = ['modules/settings/settings/admin/components/A.vue', 'modules/packages/packages/admin/composables/useB.ts', 'features/presence/admin/components/C.vue', 'features/entries/admin/pages/d.vue']
    const imports = [
      { from: 'modules/settings/settings/admin/components/A.vue', to: 'modules/packages/packages/admin/composables/useB.ts', typeOnly: false, auto: true as const },
      { from: 'features/presence/admin/components/C.vue', to: 'features/entries/admin/pages/d.vue', typeOnly: false, auto: true as const }
    ]
    expect(check({ files, imports }).door).toEqual([])
    const sources: Record<string, string> = {
      'modules/settings/settings/feature.ts': 'export default defineFeature({ needs: [], tables: [] })',
      'features/presence/feature.ts': 'export default defineFeature({ needs: [\'entries\'], tables: [] })'
    }
    const parts = { settings: PARTS.settings!, packages: PARTS['packages']!, presence: PARTS.presence!, entries: PARTS.entries! }
    expect(featureFindings({ files: [...files, ...Object.keys(sources)], imports }, file => sources[file] ?? '', parts)).toContain(
      'modules/settings/settings/admin/components/A.vue -> modules/packages/packages/admin/composables/useB.ts: modules/settings/settings/feature.ts does not list "packages" in needs'
    )
  })

  it('finds an export-map entry past a front door', () => {
    expect(exportMapFindings({
      './schema': './exports/schema.ts',
      './permissions': './kernel/permissions.ts',
      './sdk': './sdk/index.ts',
      './door': './modules/ai/ai/server/index.ts',
      './mcp': './modules/ai/ai/server/mcp/index.ts',
      './nested': { types: './features/entries/server/generate/index.ts' },
      './unknown': './nowhere/index.ts'
    })).toEqual([
      './mcp -> ./modules/ai/ai/server/mcp/index.ts',
      './nested -> ./features/entries/server/generate/index.ts',
      './unknown -> ./nowhere/index.ts'
    ])
  })

  it('lets a part use the kernel, the kernel only itself, and only an entry point an entry point', () => {
    expect(mayUse(PARTS, 'entries', 'kernel')).toBe(true)
    expect(mayUse(PARTS, 'entries', 'content-delivery')).toBe(true)
    expect(mayUse(PARTS, 'kernel', 'entries')).toBe(false)
    expect(mayUse(PARTS, 'kernel', 'exports')).toBe(false)
    expect(mayUse(PARTS, 'money', 'sdk')).toBe(false)
    expect(mayUse(PARTS, 'module-sdk', 'exports')).toBe(true)
    expect(mayUse(PARTS, 'exports', 'entries')).toBe(true)
    expect(mayUse(PARTS, 'entries', 'nowhere')).toBe(false)
  })

  // Decision 0019 point 1: canaries for the kernel's boundaries.
  it('finds the kernel importing a module or an entry point, even for a type, a module importing an entry point, and the runtime library loading the kernel', () => {
    expect(boundaryFindings(graph([
      ['kernel/hooks.ts', 'modules/search/search/server/index.ts'],
      ['kernel/types.ts', 'features/entries/shared/index.ts', true],
      ['kernel/modules/loader.ts', 'exports/modules.ts'],
      ['features/entries/server/model.ts', 'sdk/index.ts'],
      ['exports/core.ts', 'features/entries/server/index.ts'],
      ['kernel/log.ts', 'kernel/context.ts'],
      ['kernel/log-context.ts', 'kernel/context.ts', true],
      ['kernel/scrub.ts', 'kernel/context.ts', true],
      ['kernel/log.ts', 'kernel/scrub.ts'],
      ['kernel/context.ts', 'kernel/log.ts']
    ]), PARTS, ['kernel/log.ts', 'kernel/log-context.ts', 'kernel/scrub.ts'])).toEqual([
      'features/entries/server/model.ts -> sdk/index.ts: a module imports no entry point',
      'kernel/hooks.ts -> modules/search/search/server/index.ts: the kernel imports no module (nor an entry point)',
      'kernel/log.ts -> kernel/context.ts: the runtime library loads only the runtime library',
      'kernel/modules/loader.ts -> exports/modules.ts: the kernel imports no module (nor an entry point)',
      'kernel/scrub.ts -> kernel/context.ts: the runtime library loads only the runtime library',
      'kernel/types.ts -> features/entries/shared/index.ts: the kernel imports no module (nor an entry point)'
    ])
  })

  // The fault boundary and the switch ask errors, audit and settings through ports; the kernel never imports them, nor the team.
  it('finds the kernel importing errors, settings or the team, even for a type', () => {
    expect(boundaryFindings(graph([
      ['kernel/modules/fault-boundary.ts', 'modules/errors/errors/server/index.ts'],
      ['kernel/modules/module-switches.ts', 'modules/settings/settings/shared/index.ts', true],
      ['kernel/hooks.ts', 'modules/team/team/server/index.ts'],
      ['kernel/providers/providers.sql.ts', 'kernel/identity/identity.sql.ts']
    ]), PARTS, [])).toEqual([
      'kernel/hooks.ts -> modules/team/team/server/index.ts: the kernel imports no module (nor an entry point)',
      'kernel/modules/fault-boundary.ts -> modules/errors/errors/server/index.ts: the kernel imports no module (nor an entry point)',
      'kernel/modules/module-switches.ts -> modules/settings/settings/shared/index.ts: the kernel imports no module (nor an entry point)'
    ])
  })

  // RS9b: the kernel imports the team's front door only where KERNEL_TEAM_DOOR_USES lists the file (its *.sql.ts
  // holds a foreign key to a team member there); anywhere else it is a finding, and the list only shrinks.
  it('lets the kernel import the team’s front door only where KERNEL_TEAM_DOOR_USES lists it', () => {
    expect(boundaryFindings(graph([
      ['kernel/modules/module-switches.sql.ts', 'modules/team/team/server/index.ts'],
      ['kernel/providers/providers.sql.ts', 'modules/team/team/server/index.ts'],
      ['kernel/providers/providers.sql.ts', 'modules/team/team/server/identity.sql.ts'],
      ['kernel/anywhere-else.ts', 'modules/team/team/server/index.ts'],
      ['kernel/anywhere-else.ts', 'modules/team/team/server/team.sql.ts']
    ]), PARTS, [])).toEqual([
      'kernel/anywhere-else.ts -> modules/team/team/server/index.ts: the kernel imports no module (nor an entry point)',
      'kernel/anywhere-else.ts -> modules/team/team/server/team.sql.ts: the kernel imports no module (nor an entry point)'
    ])
    const listed = Object.keys(KERNEL_TEAM_DOOR_USES)
    expect(listed.sort(), 'KERNEL_TEAM_DOOR_USES only shrinks: take a file out when it no longer needs the door').toEqual([
      'kernel/modules/module-switches.sql.ts',
      'kernel/providers/providers.sql.ts'
    ])
  })

  it('reads the module list from its literals and refuses anything else', () => {
    const list = (modules: string) => `export const MODULES: readonly ModuleManifest[] = [${modules}]`
    expect(parseModules(list('defineModule({ name: \'content\', parts: [\'entries\', \'fields\'], always: true }), defineModule({ name: \'search\', parts: [\'search\'], always: false, switch: true })'))).toEqual([
      { name: 'content', parts: ['entries', 'fields'], always: true, switch: false },
      { name: 'search', parts: ['search'], always: false, switch: true }
    ])
    expect(parseModules(list('defineModule({ name: \'settings\', parts: [\'settings\'], always: true, commands: [\'settings\'] })'))).toEqual([
      { name: 'settings', parts: ['settings'], always: true, switch: false, commands: ['settings'] }
    ])
    expect(parseModules(list('defineModule({ name: \'a\', parts: [] })'))).toMatch(/required/)
    expect(parseModules(`const parts = []\n${list('defineModule({ name: \'a\', parts, always: true })')}`)).toMatch(/plain properties/)
    expect(parseModules(list('defineModule({ name: \'a\', parts: [\'a\'], always: on })'))).toMatch(/`always`/)
    expect(parseModules(list('defineModule({ name: \'a\', parts: [\'a\'], always: true, always: false })'))).toMatch(/`always` is given twice/)
    expect(parseModules(list('{ name: \'a\' }'))).toMatch(/defineModule/)
    // The list itself: exported, a constant, typed as the manifests it holds.
    const shape = /export const MODULES: readonly ModuleManifest\[\]/
    expect(parseModules('export default []')).toMatch(shape)
    expect(parseModules('const MODULES: readonly ModuleManifest[] = []')).toMatch(shape)
    expect(parseModules('export let MODULES: readonly ModuleManifest[] = []')).toMatch(shape)
    expect(parseModules('export const MODULES = []')).toMatch(shape)
    expect(parseModules('export const MODULES: ModuleManifest[] = []')).toMatch(shape)
    expect(parseModules(list(''))).toEqual([])
  })

  // Decision 0019 points 2 and 3: canaries for the module list and the always-on modules' needs.
  describe('the module list', () => {
    const parts = { kernel: PARTS.kernel!, exports: PARTS.exports!, audit: featurePart(PARTS.audit!), team: featurePart(PARTS.team!), media: featurePart(PARTS.media!), cache: featurePart(PARTS.cache!), search: featurePart(PARTS.search!), money: featurePart(PARTS.money!) }
    const feature = (needs: string[]) => `export default defineFeature({ needs: [${needs.map(need => `'${need}'`).join(', ')}], tables: [] })`
    const world = (modules: string, needs: Record<string, string[]> = {}) => {
      const sources: Record<string, string> = { [MODULE_LIST]: `export const MODULES: readonly ModuleManifest[] = [${modules}]` }
      for (const [part, list] of Object.entries(needs)) sources[manifestPath(part, parts)] = feature(list)
      const world: [Graph, (file: string) => string] = [{ files: Object.keys(sources).sort(), imports: [] }, file => sources[file] ?? '']
      return world
    }
    const module = (name: string, members: string[], always: boolean) => `defineModule({ name: '${name}', parts: [${members.map(part => `'${part}'`).join(', ')}], always: ${always} })`
    const all = [module('audit', ['audit'], true), module('team', ['team'], true), module('media', ['media'], true), module('cache', ['cache'], false), module('search', ['search'], false), module('business', ['money'], false)]

    it('passes a list that places every part once, with its listed exceptions', () => {
      expect(moduleFindings(...world(all.join(', '), { media: ['cache', 'audit'], search: ['media'] }), parts, { media: { cache: 'clears the cache' } })).toEqual([])
    })

    it('finds a part in no module, a part in two, and a module listing the kernel, an entry point or an unknown part', () => {
      expect(moduleFindings(...world([
        module('audit', ['audit', 'team'], true), module('team', ['team', 'kernel'], true), module('media', ['media', 'exports', 'ghost'], true),
        module('cache', ['cache'], false), module('search', ['search'], false)
      ].join(', ')), parts, {})).toEqual([
        'exports/modules.ts: "money" is in no module',
        'exports/modules.ts: "team" is in two modules, "audit" and "team"',
        'exports/modules.ts: the module "media" lists "exports", which is no part of a module (the kernel and the entry points are in none)',
        'exports/modules.ts: the module "media" lists "ghost", which is no part of a module (the kernel and the entry points are in none)',
        'exports/modules.ts: the module "team" lists "kernel", which is no part of a module (the kernel and the entry points are in none)'
      ])
      expect(moduleFindings(...world([...all, module('audit', [], true)].join(', ')), parts, {})).toEqual([
        'exports/modules.ts: the module "audit" has no parts',
        'exports/modules.ts: the module "audit" is listed twice'
      ])
    })

    it('finds an always-on module with a switch', () => {
      const withSwitch = [module('audit', ['audit'], true).replace(' })', ', switch: true })'), ...all.slice(1)]
      expect(moduleFindings(...world(withSwitch.join(', ')), parts, {})).toEqual([
        'exports/modules.ts: the module "audit" is always on, so it has no switch (take out `switch: true`, or make it `always: false`)'
      ])
      expect(parseModules('export const MODULES: readonly ModuleManifest[] = [defineModule({ name: \'a\', parts: [\'a\'], always: true, switch: false })]')).toMatch(/`switch`/)
    })

    it('finds a new always-on module needing a switched one, a pair that is gone, and one without a reason', () => {
      expect(moduleFindings(...world(all.join(', '), { media: ['cache', 'audit'], team: ['money', 'search'], search: ['media'] }), parts, { media: { cache: ' ' }, audit: { cache: 'it did once' } })).toEqual([
        'ALWAYS_NEEDS_SWITCHED: "audit -> cache" is no longer an always-on module needing a switched one; take it out (the list only shrinks)',
        'ALWAYS_NEEDS_SWITCHED: "media -> cache" gives no reason',
        'team -> business: the always-on module "team" needs the switched module "business" (team needs money); invert it (a registration "business" makes, or an event on the bus): ALWAYS_NEEDS_SWITCHED only shrinks',
        'team -> search: the always-on module "team" needs the switched module "search" (team needs search); invert it (a registration "search" makes, or an event on the bus): ALWAYS_NEEDS_SWITCHED only shrinks'
      ])
    })

    it('refuses a missing or unreadable module list', () => {
      expect(moduleFindings({ files: [], imports: [] }, () => '', parts, {})).toEqual(['exports/modules.ts: missing (core\'s modules are listed there with defineModule, kernel/module.ts)'])
      expect(moduleFindings(...world('defineModule()'), parts, {})).toEqual(['exports/modules.ts: each module is `defineModule({ name, parts, always })`'])
    })

    it('finds a need between modules that the part does not declare', () => {
      const sources: Record<string, string> = {
        'modules/media/media/feature.ts': feature([]),
        'modules/team/team/feature.ts': feature([]),
        'modules/media/media/server/media.ts': '',
        'modules/team/team/server/index.ts': ''
      }
      expect(featureFindings({ files: Object.keys(sources).sort(), imports: [{ from: 'modules/media/media/server/media.ts', to: 'modules/team/team/server/index.ts', typeOnly: false }] }, file => sources[file] ?? '', { kernel: PARTS.kernel!, media: PARTS.media!, team: PARTS.team! })).toEqual([
        'modules/media/media/server/media.ts -> modules/team/team/server/index.ts: modules/media/media/feature.ts does not list "team" in needs'
      ])
    })
  })

  describe('the modules\' permissions', () => {
    const modules = `export const MODULES: readonly ModuleManifest[] = [defineModule({ name: 'media', parts: ['media'], always: true }), defineModule({ name: 'team', parts: ['team'], always: true }), defineModule({ name: 'delivery', parts: ['content-delivery'], always: true })]`
    const declare = (module: string, namespaces: string[], actions: string[], steps: string[] = []) => `export const p = defineModulePermissions('${module}', { namespaces: [${namespaces.map(each => `'${each}'`).join(', ')}], actions: { ${actions.map(each => `'${each}': []`).join(', ')} }, steps: { ${steps.map(each => `'${each}': []`).join(', ')} } })`
    const world = (sources: Record<string, string>) => {
      const all: Record<string, string> = { [MODULE_LIST]: modules, 'kernel/actions.ts': 'export const KERNEL_ACTIONS = { \'modules.manage\': [\'admin\'] } as const satisfies Readonly<Record<string, readonly ActionClass[]>>', ...sources }
      const world: [Graph, (file: string) => string] = [{ files: Object.keys(all).sort(), imports: [] }, file => all[file] ?? '']
      return world
    }
    const good = {
      'modules/media/media/shared/permissions.ts': declare('media', ['media'], ['media.read'], ['media.edit']),
      'modules/team/team/shared/permissions.ts': declare('team', ['team', 'tokens'], ['team.read', 'tokens.read']),
      'kernel/permissions.ts': 'const read = (action: string) => action.endsWith(\'.read\')'
    }

    it('passes declarations in their own module\'s parts, within their namespaces, and a kernel that names none of them', () => {
      expect(permissionFindings(...world(good), {}, {})).toEqual([])
    })

    it('finds an action outside the module\'s namespaces, a namespace with two declarers, and a declaration in another module\'s part', () => {
      expect(permissionFindings(...world({
        ...good,
        'modules/team/team/shared/permissions.ts': declare('team', ['team', 'media'], ['team.read', 'media.crop', 'rebuild.read']),
        'modules/delivery/content-delivery/shared/permissions.ts': declare('media', ['modules', 'build'], ['build.report'])
      }), {}, {})).toEqual([
        'modules/delivery/content-delivery/shared/permissions.ts: declares the permissions of "media", but the part "content-delivery" is in the module "delivery"',
        'modules/delivery/content-delivery/shared/permissions.ts: the namespace "modules" is declared by the kernel too (no namespace has two declarers)',
        'modules/media/media/shared/permissions.ts: the module "media" declares its permissions in modules/delivery/content-delivery/shared/permissions.ts too',
        'modules/team/team/shared/permissions.ts: "rebuild.read" starts with none of the module\'s namespaces (team, media)',
        'modules/team/team/shared/permissions.ts: the namespace "media" is declared by the module "media" too (no namespace has two declarers)'
      ])
    })

    it('finds a module\'s action named in the kernel (canary: \'media.read\'), and lets the map\'s exceptions only shrink', () => {
      const naming = { ...good, 'kernel/permissions.ts': 'const read = [\'media.read\']\nconst step = `media.edit`' }
      expect(permissionFindings(...world(naming), {}, {})).toEqual([
        'kernel/permissions.ts:1: names "media.read", an action of the module "media"; the kernel names no module\'s action (decision 0019 point 1.3): let the module declare what the kernel needs',
        'kernel/permissions.ts:2: names "media.edit", an action of the module "media"; the kernel names no module\'s action (decision 0019 point 1.3): let the module declare what the kernel needs'
      ])
      expect(permissionFindings(...world(naming), { 'media.read': { 'kernel/permissions.ts': 'until it moves' }, 'media.edit': { 'kernel/permissions.ts': ' ' }, 'team.read': { 'kernel/context.ts': 'it did once' } }, {})).toEqual([
        'KERNEL_NAMES_MODULE_ACTION: "kernel/context.ts" no longer names "team.read"; take it out (the list only shrinks)',
        'KERNEL_NAMES_MODULE_ACTION: "media.edit" in "kernel/permissions.ts" gives no reason'
      ])
    })

    it('finds an action of a namespace whose actions a module registers as they come named in the kernel (canary: \'collections.\')', () => {
      const content = 'export const p = defineModulePermissions(\'content\', { namespaces: [\'content\', \'collections\'], actions: { \'content.read\': [] }, registers: COLLECTION_ACTION })'
      const naming = { ...good, [MODULE_LIST]: `${modules.slice(0, -1)}, defineModule({ name: 'content', parts: ['entries'], always: true })]`, 'features/entries/shared/permissions.ts': content, 'kernel/permissions.ts': 'const verb = /x/.exec(\'collections.posts.read\')\nconst action = `collections.${slug}.delete`\nconst type: `collections.${string}` = name\nconst word = \'collections\'' }
      expect(permissionFindings(...world(naming), {}, {})).toEqual([
        'kernel/permissions.ts:1: names "collections.posts.read", an action of the module "content"; the kernel names no module\'s action (decision 0019 point 1.3): let the module declare what the kernel needs',
        'kernel/permissions.ts:2: names "collections.", an action of the module "content"; the kernel names no module\'s action (decision 0019 point 1.3): let the module declare what the kernel needs'
      ])
    })

    it('finds a module checking an action of one it does not need, unless it is a shared gate or a listed pair, and lets the list only shrink', () => {
      const shares = 'export const p = defineModulePermissions(\'media\', { namespaces: [\'media\'], actions: { \'media.read\': [], \'media.upload\': [] }, shared: [\'media.read\', \'media.gone\'] })'
      const checking = {
        ...good,
        'modules/media/media/shared/permissions.ts': shares,
        'modules/delivery/content-delivery/server/rebuild.ts': 'assertCan(ctx.actor, \'media.read\')\nassertCan(ctx.actor, \'media.upload\')\nconst ok = ctx.can(\'team.read\')\nlog(\'media.upload\')'
      }
      expect(permissionFindings(...world(checking), {}, {})).toEqual([
        'modules/delivery/content-delivery/server/rebuild.ts:2: checks "media.upload", an action of the module "media", which the module "delivery" does not need and which is no shared gate: need it, let "media" share it, or list the pair in MODULE_CHECKS_OTHERS_ACTION with its reason',
        'modules/delivery/content-delivery/server/rebuild.ts:3: checks "team.read", an action of the module "team", which the module "delivery" does not need and which is no shared gate: need it, let "team" share it, or list the pair in MODULE_CHECKS_OTHERS_ACTION with its reason',
        'modules/media/media/shared/permissions.ts: shares "media.gone", which it does not declare'
      ])
      expect(permissionFindings(...world(checking), {}, { delivery: { 'media.upload': 'until it moves', 'team.read': ' ', 'media.read': 'a shared gate needs no entry' } })).toEqual([
        'MODULE_CHECKS_OTHERS_ACTION: "delivery" checking "team.read" gives no reason',
        'MODULE_CHECKS_OTHERS_ACTION: the module "delivery" no longer checks "media.read"; take it out (the list only shrinks)',
        'modules/media/media/shared/permissions.ts: shares "media.gone", which it does not declare'
      ])
    })

    it('refuses a declaration it can\'t read from its literals', () => {
      expect(permissionFindings(...world({ ...good, 'modules/media/media/shared/permissions.ts': 'export const p = defineModulePermissions(name, {})' }), {}, {})).toEqual([
        'modules/media/media/shared/permissions.ts: defineModulePermissions takes the module\'s name as a string and an object literal'
      ])
    })
  })

  it('finds an import across the wall, and a feature manifest that needs the other side', () => {
    expect(crossedSides(graph([
      ['modules/accounts/accounts/server/auth.ts', 'modules/team/team/server/index.ts'],
      ['modules/team/team/server/team.ts', 'modules/accounts/accounts/server/index.ts'],
      ['modules/team/team/server/team.ts', 'modules/audit/audit/server/index.ts']
    ]))).toEqual([
      'modules/accounts/accounts/server/auth.ts -> modules/team/team/server/index.ts',
      'modules/team/team/server/team.ts -> modules/accounts/accounts/server/index.ts'
    ])
    expect(crossedSides(graph([]), [['team', 'accounts']], part => part === 'team' ? ['audit', 'accounts'] : [])).toEqual(['feature.ts: team needs accounts'])
  })

  it('finds a website part in core and every import of one (decision 0012)', () => {
    expect(movedParts(graph([
      ['modules/ai/ai/server/mcp/tools.ts', 'features/pages/server/index.ts'],
      ['modules/delivery/content-delivery/server/public.ts', 'features/layout/server/index.ts', true],
      ['modules/packages/packages/server/modules.ts', 'features/redirects/server/index.ts'],
      ['features/entries/server/collections.ts', 'features/data/server/index.ts']
    ]))).toEqual([
      'features/layout/server/index.ts',
      'features/pages/server/index.ts',
      'features/redirects/server/index.ts',
      'modules/ai/ai/server/mcp/tools.ts -> features/pages/server/index.ts',
      'modules/delivery/content-delivery/server/public.ts -> features/layout/server/index.ts',
      'modules/packages/packages/server/modules.ts -> features/redirects/server/index.ts'
    ])
  })

  describe('the hand-built context rule', () => {
    const found = (text: string) => handBuiltContexts('x.ts', text)

    it('finds a context made with each of the actor makers', () => {
      expect(found('const a = { db, actor: systemActor(\'x\'), via: \'cli\' }')).toEqual(['x.ts:1'])
      expect(found('const a = { db, actor: moduleActor(\'x\'), via: \'cli\' }')).toEqual(['x.ts:1'])
      expect(found('const a = { db, actor: programActor(\'x\', []), via: \'api\' }')).toEqual(['x.ts:1'])
    })

    it('finds a context with only an actor and a way in, one copied from another, and one in a nested call', () => {
      expect(found('const upkeep = { actor: systemActor(\'x\'), via: \'cli\' as const }')).toEqual(['x.ts:1'])
      expect(found('const a = { ...ctx, actor: systemActor(\'x\') }')).toEqual(['x.ts:1'])
      expect(found('run(() => ({ db, actor: systemActor(\'x\') }))')).toEqual(['x.ts:1'])
    })

    it('finds the descriptor form of Object.create and defineProperties, and Object.assign', () => {
      expect(found('Object.create(ctx, { actor: { value: moduleReader(plugin), enumerable: true } })')).toEqual(['x.ts:1'])
      expect(found('Object.create(ctx, { actor: { value: systemActor(\'x\') }, via: { value: \'api\' } })')).toEqual(['x.ts:1'])
      expect(found('Object.assign(ctx, { actor: moduleActor(\'x\') })')).toEqual(['x.ts:1'])
    })

    it('finds moduleReader, an assignment, and a shorthand actor filled by a maker in the same function', () => {
      expect(found('const a = { db, actor: moduleReader(\'x\'), via: \'api\' }')).toEqual(['x.ts:1'])
      expect(found('ctx.actor = moduleActor(name)')).toEqual(['x.ts:1'])
      expect(found('ctx.actor = programActor(\'x\', [])')).toEqual(['x.ts:1'])
      expect(found('function f() { const actor = systemActor(\'x\'); return { db, actor } }')).toEqual(['x.ts:1'])
      expect(found('function f() { const reader = moduleReader(\'x\'); return Object.create(ctx, { actor: { value: reader } }) }')).toEqual(['x.ts:1'])
      // An assignment is refused whatever it assigns.
      expect(found('ctx.actor = session.value')).toEqual(['x.ts:1'])
    })

    it('finds a copy of a context, or one made from a database, given any actor, but not a payload or nobody', () => {
      expect(found('function f(actor) { return { db, actor } }')).toEqual(['x.ts:1'])
      expect(found('const a = { db, actor: { id, role, name }, via: ctx.via }')).toEqual(['x.ts:1'])
      expect(found('const forged = { ...ctx, actor: other }')).toEqual(['x.ts:1'])
      expect(found('const forged = { ...baseContext(runtime, \'admin\'), actor: member }')).toEqual(['x.ts:1'])
      expect(found('const nobody = { ...ctx, actor: null }')).toEqual([])
      expect(found('send({ ...(body ? { body } : {}), method, actor: { id, role } })')).toEqual([])
      expect(found('const who = { actor: member, label }')).toEqual([])
    })

    it('finds a maker imported under another name or called through a namespace', () => {
      expect(found('import { systemActor as sa } from \'./actor.ts\'\nconst a = { db, actor: sa(\'x\') }')).toEqual(['x.ts:2'])
      expect(found('import * as kernel from \'./actor.ts\'\nctx.actor = kernel.moduleActor(\'x\')')).toEqual(['x.ts:2'])
      expect(found('import * as kernel from \'./actor.ts\'\nconst a = { actor: kernel.systemActor(\'x\') }')).toEqual(['x.ts:2'])
    })

    it('finds any actor key in a descriptor for Object.create or defineProperties, whatever its value', () => {
      expect(found('Object.create(ctx, { actor: { value: actorOf(member), enumerable: true } })')).toEqual(['x.ts:1'])
      expect(found('Object.create(ctx, { actor: { value: maker } })')).toEqual(['x.ts:1'])
      expect(found('Object.defineProperties(ctx, { actor: { get: () => other } })')).toEqual(['x.ts:1'])
      expect(found('Object.create(ctx, { ...(foreign ? { actor: { value: a } } : {}) })')).toEqual(['x.ts:1'])
      expect(found('Object.create(ctx, { via: { value: \'api\' } })')).toEqual([])
    })

    it('finds Object.defineProperty on actor and a computed-string assignment', () => {
      expect(found('Object.defineProperty(ctx, \'actor\', { value: moduleActor(\'x\') })')).toEqual(['x.ts:1'])
      expect(found('Object.defineProperty(ctx, \'via\', { value: \'api\' })')).toEqual([])
      expect(found('ctx[\'actor\'] = moduleActor(\'x\')')).toEqual(['x.ts:1'])
      expect(found('ctx[\'actor\'] = session.value')).toEqual(['x.ts:1'])
    })

    it('passes only an audit entry or exactly { actor, tokenId } as data', () => {
      expect(found('const a = { db, actor: systemActor(\'x\'), via: \'cli\', tokenId: null }')).toEqual(['x.ts:1'])
      expect(found('const a = { db, actor: systemActor(\'x\'), action: \'a.b\' }')).toEqual(['x.ts:1'])
      expect(found('audit({ action: \'a.b\', targetType: \'t\', summary: \'s\', via: \'api\', actor: moduleActor(\'x\') })')).toEqual([])
      expect(found('return { actor: programActor(row.name, []), tokenId: row.id }')).toEqual([])
    })

    it('lets audit data, a made actor kept for later and a context from the kernel through', () => {
      expect(found('audit({ action: \'a.b\', summary: \'s\', via: \'api\', actor: moduleActor(\'x\'), windowMs: null })')).toEqual([])
      expect(found('return { actor: programActor(row.name, row.actions), tokenId: row.id }')).toEqual([])
      expect(found('const a = systemContext(ctx, \'x\'), b = rootContext(db, \'y\')')).toEqual([])
      expect(found('const a = bindPrincipal(requestContext(runtime, \'api\'), moduleActor(plugin)), b = actingAs(ctx, maker)')).toEqual([])
    })
  })

  it('finds a deep import and a runtime cycle, and ignores type-only cycles', () => {
    const found = check(graph([
      ['kernel/hooks.ts', 'modules/search/search/server/search.ts'],
      ['modules/search/search/server/search.ts', 'features/entries/server/collections.ts'],
      ['features/entries/server/collections.ts', 'modules/search/search/server/search.ts'],
      ['features/data/server/index.ts', 'features/fields/shared/index.ts', true],
      ['features/fields/shared/index.ts', 'features/data/server/index.ts', true]
    ]))
    expect(found.door).toContain('modules/search/search/server/search.ts -> features/entries/server/collections.ts')
    expect(found.cycle).toEqual(['features/entries/server/collections.ts | modules/search/search/server/search.ts'])
    expect(runtimeCycles(graph([['a/x.ts', 'b/y.ts', true], ['b/y.ts', 'a/x.ts', true]]))).toEqual([])
  })

  // Decision 0003 point 20.2: a table belongs to the part whose *.sql.ts declares it; its name is followed through re-exports.
  it('finds an import of another part’s table through front doors and re-exports, and allows the owner, foreign keys and the gatherer', () => {
    const sources: Record<string, string> = {
      'modules/team/team/server/team.sql.ts': 'export const apiTokens = pgTable(\'api_tokens\', {})',
      'modules/team/team/server/index.ts': 'export { apiTokens as tokens } from \'./team.sql.ts\'\nexport * from \'./auth.ts\'',
      'modules/team/team/server/auth.ts': 'import { apiTokens } from \'./team.sql.ts\'',
      'modules/audit/audit/server/audit.sql.ts': 'export const auditLog = pgTable(\'audit_log\', {})',
      'modules/audit/audit/server/index.ts': 'import { auditLog } from \'./audit.sql.ts\'\nexport { auditLog }',
      'modules/audit/audit/server/audit.ts': 'import { auditLog } from \'./audit.sql.ts\'',
      'modules/media/media/server/media.sql.ts': 'import { auditLog } from \'../../../../modules/audit/audit/server/index.ts\'\nimport { apiTokens } from \'../../../../modules/team/team/server/index.ts\'\nexport const media = pgTable(\'media\', { a: uuid().references(() => auditLog.id), b: uuid().references(() => apiTokens.id) })',
      'modules/media/media/server/media.ts': 'import { tokens } from \'../../../../modules/team/team/server/index.ts\'\nimport { auditLog } from \'../../../../modules/audit/audit/server/index.ts\'\nimport type { Row } from \'../../../../modules/audit/audit/server/index.ts\'',
      'modules/search/search/server/search.ts': 'import { media } from \'../../../../exports/tables.ts\'',
      'kernel/hooks.ts': 'import { auditLog } from \'../modules/audit/audit/server/index.ts\'',
      'exports/tables.ts': 'export * from \'../modules/media/media/server/media.sql.ts\''
    }
    const files = Object.keys(sources).sort()
    // Own table, a foreign key in a *.sql.ts, the gatherer: allowed. The kernel using audit is the boundary check's.
    expect(tableImports({ files, imports: [] }, file => sources[file] ?? '', PARTS, (from, to) => mayUse(PARTS, from, to))).toEqual([
      'modules/media/media/server/media.ts -> auditLog (audit)',
      'modules/media/media/server/media.ts -> tokens (team)'
    ])
  })

  // RS9b: the team's two tables are declared in the team's own *.sql.ts (TABLE_OWNERS is empty), so the declaring
  // part owns them; a foreign key in a *.sql.ts is fine, and another file importing the table outside one is not.
  it('counts the team’s tables, declared in the team’s own *.sql.ts, as the team’s', () => {
    const sources: Record<string, string> = {
      'modules/team/team/server/identity.sql.ts': 'export const teamMembers = pgTable(\'team_members\', {})\nexport const teamRoles = pgTable(\'team_roles\', {})',
      'modules/team/team/server/index.ts': 'export { teamMembers } from \'./identity.sql.ts\'',
      'kernel/modules/module-switches.sql.ts': 'import { teamMembers } from \'../../modules/team/team/server/index.ts\'',
      'modules/delivery/content-delivery/server/previews.sql.ts': 'import { teamMembers } from \'../../../../modules/team/team/server/index.ts\'',
      'modules/delivery/content-delivery/server/previews.ts': 'import { teamMembers } from \'../../../../modules/team/team/server/index.ts\'',
      'kernel/identity/identity.sql.ts': 'export const idempotencyKeys = pgTable(\'idempotency_keys\', {})',
      'features/retention/server/retention.ts': 'import { idempotencyKeys } from \'../../../kernel/identity/identity.sql.ts\''
    }
    expect(tableImports({ files: Object.keys(sources).sort(), imports: [] }, file => sources[file] ?? '', PARTS, () => true)).toEqual([
      'features/retention/server/retention.ts -> idempotencyKeys (kernel)',
      'modules/delivery/content-delivery/server/previews.ts -> teamMembers (team)'
    ])
    expect(Object.keys(TABLE_OWNERS)).toEqual([])
  })

  it('reads a feature manifest from its literals and refuses anything else', () => {
    expect(parseManifest('export default defineFeature({ needs: [\'audit\'], tables: [\'a\', \'b\'], referenceable: [\'a\'] })')).toEqual({ needs: ['audit'], tables: ['a', 'b'], referenceable: ['a'], policies: [], unguarded: [] })
    // The switch moved to the module list: a part no longer says it is optional.
    expect(parseManifest('export default defineFeature({ optional: true, needs: [], tables: [] })')).toMatch(/`optional` is gone/)
    expect(parseManifest('export default defineFeature({ needs: [], tables: [] })')).toEqual({ needs: [], tables: [], referenceable: [], policies: [], unguarded: [] })
    expect(parseManifest('const needs = []\nexport default defineFeature({ needs, tables: [] })')).toMatch(/plain properties/)
    expect(parseManifest('export default defineFeature({ needs: [] })')).toMatch(/required/)
    expect(parseManifest('export default {}')).toMatch(/defineFeature/)
  })

  // Decision 0003 point 20.4: needs and tables both ways, foreign keys to referenceable tables, and what front doors export.
  it('finds code that breaks a feature manifest', () => {
    const parts = { kernel: PARTS.kernel!, audit: PARTS.audit!, team: PARTS.team!, media: PARTS.media! }
    const feature = (body: string) => `export default defineFeature({ ${body} })`
    const sources: Record<string, string> = {
      'modules/audit/audit/feature.ts': feature('needs: [], tables: [\'auditLog\']'),
      'modules/audit/audit/server/audit.sql.ts': 'export const auditLog = pgTable(\'audit_log\', {})',
      'modules/audit/audit/server/index.ts': 'export { auditLog } from \'./audit.sql.ts\'',
      'modules/team/team/feature.ts': feature('needs: [\'media\'], tables: [\'apiTokens\', \'ghost\'], referenceable: [\'apiTokens\']'),
      'modules/team/team/server/team.sql.ts': 'export const apiTokens = pgTable(\'api_tokens\', {})\nexport const sessions = pgTable(\'sessions\', {})',
      'modules/team/team/server/index.ts': 'export { apiTokens } from \'./team.sql.ts\'',
      'modules/team/team/server/team.ts': 'import { audit } from \'../../../modules/audit/audit/server/index.ts\'',
      'modules/media/media/feature.ts': feature('needs: [\'team\'], tables: [\'media\']'),
      'modules/media/media/server/media.sql.ts': 'import { auditLog } from \'../../../../modules/audit/audit/server/index.ts\'\nimport { apiTokens } from \'../../../../modules/team/team/server/index.ts\'\nexport const media = pgTable(\'media\', { a: uuid().references(() => auditLog.id), b: uuid().references(() => apiTokens.id) })',
      'modules/media/media/server/index.ts': 'export * from \'./media.sql.ts\''
    }
    const files = Object.keys(sources).sort()
    const imports = [
      { from: 'modules/team/team/server/team.ts', to: 'modules/audit/audit/server/index.ts', typeOnly: false },
      { from: 'modules/media/media/server/media.sql.ts', to: 'modules/audit/audit/server/index.ts', typeOnly: false }
    ]
    // The media.sql.ts foreign key through the audit door is no need of audit (RS9b: a foreign key in a *.sql.ts
    // is allowed and does not make the part need the owner), so that "does not list in needs" line is gone.
    expect(featureFindings({ files, imports }, file => sources[file] ?? '', parts)).toEqual([
      'modules/audit/audit/server/index.ts: exports the table "auditLog", which modules/audit/audit/feature.ts does not list in referenceable (only referenceable tables leave a part)',
      'modules/media/media/feature.ts: lists "team" in needs but imports none of its front doors',
      'modules/media/media/server/index.ts: exports the table "media", which modules/media/media/feature.ts does not list in referenceable (only referenceable tables leave a part)',
      'modules/media/media/server/media.sql.ts: foreign key to "auditLog" of audit, which modules/audit/audit/feature.ts does not list in referenceable',
      'modules/team/team/feature.ts: lists "media" in needs but imports none of its front doors',
      'modules/team/team/feature.ts: lists the table "ghost" in tables but does not declare it',
      'modules/team/team/feature.ts: owns the table "sessions" but does not list it in tables',
      'modules/team/team/server/team.ts -> modules/audit/audit/server/index.ts: modules/team/team/feature.ts does not list "audit" in needs'
    ])
  })

  it('finds a missing or unreadable manifest, and needs or referenceable tables that point nowhere', () => {
    const parts = { kernel: PARTS.kernel!, audit: PARTS.audit!, team: PARTS.team!, media: PARTS.media! }
    const sources: Record<string, string> = {
      'modules/team/team/feature.ts': 'export default {}',
      'modules/media/media/feature.ts': 'export default defineFeature({ needs: [\'kernel\', \'media\'], tables: [], referenceable: [\'ghost\'] })'
    }
    expect(featureFindings({ files: Object.keys(sources).sort(), imports: [] }, file => sources[file] ?? '', parts)).toEqual([
      'audit: no modules/audit/audit/feature.ts (a feature declares itself with defineFeature, kernel/feature.ts)',
      'modules/media/media/feature.ts: "ghost" is referenceable but not in tables',
      'modules/media/media/feature.ts: needs "kernel", which is no feature (the kernel is every part\'s)',
      'modules/media/media/feature.ts: needs itself',
      'modules/team/team/feature.ts: it must be `export default defineFeature({ … })`'
    ])
  })

  // Decision 0019 point 8.2: a part opens or leaves unguarded only its own tables, and leaves none unguarded the map does not list.
  it('finds row-level policies on a table the part does not own and an unguarded table nobody listed', () => {
    const parts = { kernel: PARTS.kernel!, audit: PARTS.audit!, team: PARTS.team!, media: PARTS.media! }
    const policy = (table: string) => `{ table: '${table}', to: 'content', verbs: ['select'], why: 'a reason' }`
    const sources: Record<string, string> = {
      'modules/audit/audit/feature.ts': `export default defineFeature({ needs: [], tables: ['auditLog'], policies: [${policy('auditLog')}] })`,
      'modules/audit/audit/server/audit.sql.ts': `export const auditLog = pgTable('audit_log', {})`,
      'modules/team/team/feature.ts': `export default defineFeature({ needs: [], tables: ['apiTokens'], policies: [${policy('media')}], unguarded: [{ table: 'apiTokens', why: 'no' }] })`,
      'modules/team/team/server/team.sql.ts': `export const apiTokens = pgTable('api_tokens', {})`,
      'modules/media/media/feature.ts': `export default defineFeature({ needs: [], tables: ['media'], unguarded: [{ table: 'auditLog', why: 'no' }] })`,
      'modules/media/media/server/media.sql.ts': `export const media = pgTable('media', {})`
    }
    expect(featureFindings({ files: Object.keys(sources).sort(), imports: [] }, file => sources[file] ?? '', parts)).toEqual([
      'modules/media/media/feature.ts: leaves "auditLog" unguarded, which is not in tables',
      'modules/team/team/feature.ts: leaves "apiTokens" unguarded, which UNGUARDED_TABLES (scripts/architecture/map.ts) does not list: every table is guarded by row-level security',
      'modules/team/team/feature.ts: opens "media" in policies, which is not in tables'
    ])
    expect(parseManifest(`export default defineFeature({ needs: [], tables: [], policies: ['auditLog'] })`)).toMatch(/object literals/)
  })

  it('lists only tables a part still leaves unguarded (the list only shrinks)', () => {
    const read = fileReader(SHADE_ROOT)
    const unguarded = Object.keys(PARTS).filter(name => hasManifest(name)).flatMap((name) => {
      const manifest = parseManifest(read(manifestPath(name, PARTS, coreModuleOf)))
      return typeof manifest === 'string' ? [] : manifest.unguarded
    })
    expect(Object.keys(UNGUARDED_TABLES).filter(table => !unguarded.includes(table)), 'Take these out of UNGUARDED_TABLES').toEqual([])
  })

  it('lets the baseline only shrink: new findings fail, fixed ones must leave it, a shrunk cycle replaces the bigger one', () => {
    const before: Baseline = { door: ['a -> b', 'c -> d'], table: ['g -> t (p)', 'h -> u (q)'], cycle: ['x | y | z'] }
    const now = { unmapped: [], door: ['a -> b', 'e -> f'], table: ['g -> t (p)', 'i -> v (r)'], cycle: ['x | y'] }
    expect(compare(now, before)).toEqual({
      added: { door: ['e -> f'], table: ['i -> v (r)'], cycle: [] },
      fixed: { door: ['c -> d'], table: ['h -> u (q)'], cycle: ['x | y | z'] }
    })
    expect(shrink(now, before)).toEqual({ door: ['a -> b'], table: ['g -> t (p)'], cycle: ['x | y'] })
  })
})

/*
 * The generated schema files (RS5a): a generated file is only ever written by the generator — its header says so
 * and an entities file carries a sha256 of its body, so a hand edit is detectable — and an entity declaration names
 * only its own module's tables (kernel/entities/validate.ts holds declarations to that; the renderer refuses a
 * reference to anything else).
 */
describe('the generated schema files', () => {
  const REPO = fileURLToPath(new URL('../../../', import.meta.url))
  const GENERATED_HEADER = '/*\n * GENERATED by'
  const generatedFiles = globSync('shade/**/*.generated.sql.ts', { cwd: REPO }).map(file => file.replaceAll('\\', '/'))
  /** The only files that may write a generated schema file: the table generators. */
  const GENERATORS = [
    'apps/api/src/console/generate-entities.ts',
    'shade/module-sdk/tools/collections.ts',
    'shade/module-sdk/tools/entities.ts'
  ]

  it('marks every generated schema file with the GENERATED header', () => {
    expect(generatedFiles.length).toBeGreaterThan(0)
    const unmarked = generatedFiles.filter(file => !readFileSync(join(REPO, file), 'utf8').startsWith(GENERATED_HEADER))
    expect(unmarked, `A generated file without the header is not recognisable as generated:\n${unmarked.join('\n')}`).toEqual([])
  })

  it('hashes every entities generated file: the header’s sha256 matches the body', () => {
    const entityFiles = generatedFiles.filter(file => file.endsWith('entities.generated.sql.ts'))
    for (const file of entityFiles) {
      const content = readFileSync(join(REPO, file), 'utf8')
      const hash = /hash: sha256:([0-9a-f]{64})/.exec(content)
      expect(hash, `${file} has no hash line in its header`).not.toBeNull()
      const body = content.slice(content.indexOf(' */') + 4)
      expect(createHash('sha256').update(body).digest('hex'), `${file} was edited by hand (or its hash is wrong)`).toBe(hash![1])
    }
  })

  it('is written only by the generators', () => {
    const writers: string[] = []
    for (const file of globSync('{shade,apps/api/src}/**/*.ts', { cwd: REPO, exclude: ['**/test/**', '**/*.generated.sql.ts', '**/node_modules/**'] }).map(found => found.replaceAll('\\', '/'))) {
      const content = readFileSync(join(REPO, file), 'utf8')
      // A file that calls writeFile and names a generated schema file's path.
      if (/\bwriteFile(Sync)?\(/.test(content) && /'[^']*\.generated\.sql\.ts'/.test(content)) writers.push(file)
    }
    expect(writers.sort(), `Only the generators may write a generated file:\n${writers.join('\n')}`).toEqual([...GENERATORS].sort())
  })
})
