import ts from 'typescript'
import { inModuleFolder, moduleOfFile, partOf, pathInPart, type Graph } from './graph.ts'
import { edgeImportsOnlyTables, exportedTables, foreignKeys, tableOwners } from './tables.ts'
import { ALWAYS_NEEDS_SWITCHED, ENTRY_POINTS, FRONT_DOORS, KERNEL, PARTS, UNGUARDED_TABLES, type Part } from './map.ts'

/*
 * The feature manifests (decision 0003, point 20.4): every part apart from the kernel and the entry points has a
 * `feature.ts` at the root of its folder (`export default defineFeature({ needs, tables, … })`, see
 * `kernel/feature.ts`). It is read with the TypeScript parser, never imported, and held against the code:
 * - `needs` lists the parts whose front doors the feature imports, exactly (the kernel is every part's);
 * - `tables` lists the tables the feature owns (declared in its `*.sql.ts` files, or given to it by `TABLE_OWNERS`), exactly;
 * - another part's `*.sql.ts` holds a foreign key only to a table the owner lists in `referenceable`;
 * - a front door exports no table that its owner does not list in `referenceable` (`shade/exports/tables-all.ts` gathers them all);
 * - `policies` (a table opened to another owner under row-level security) and `unguarded` (a table open to every owner)
 *   name only the part's own tables, and `unguarded` only those `UNGUARDED_TABLES` lists, a list that only shrinks.
 * The kernel has no manifest: it is the base everything plugs into, not a feature, and it is never switched off.
 * Nothing here goes in the baseline: a finding is fixed, not listed.
 */

export interface FeatureManifest {
  needs: string[]
  tables: string[]
  referenceable: string[]
  /** The tables its `policies` open to another owner, by exported name. */
  policies: string[]
  /** The tables it leaves open to every owner (`unguarded`), by exported name. */
  unguarded: string[]
}

/** Whether the part has a manifest: every part but the kernel and the entry points (which assemble the others). */
export const hasManifest = (name: string, parts: Record<string, Part> = PARTS) => !!parts[name] && name !== KERNEL && !ENTRY_POINTS.includes(name)

/**
 * The part-to-module map read from the module folders (RS9a): every file of `modules/<module>/<part>/…` says the
 * part `<part>` is in the module `<module>`. `shade/exports/modules.ts` keeps naming the parts, and the test holds
 * the two to each other.
 */
export function folderModuleOf(graph: Graph): Map<string, string> {
  const map = new Map<string, string>()
  for (const file of graph.files) {
    if (!inModuleFolder(file)) continue
    const segments = file.split('/')
    // A part's files are `modules/<module>/<part>/<inside the part>`: at least one segment inside the part.
    if (segments.length < 4) continue
    map.set(segments[2]!, moduleOfFile(file))
  }
  return map
}

/**
 * Which module each part is in: read from the module folders where a part has one (RS9a), from the manifest's
 * `parts` lists elsewhere.
 */
export function moduleOfParts(graph: Graph, read: (file: string) => string): Map<string, string> {
  const modules = parseModules(read(MODULE_LIST))
  const map = new Map<string, string>()
  if (typeof modules !== 'string') for (const module of modules) for (const part of module.parts) map.set(part, module.name)
  for (const [part, module] of folderModuleOf(graph)) map.set(part, module)
  return map
}

/** Where a part's manifest is: `features/<name>/feature.ts`, `business/<name>/feature.ts`, `modules/<module>/<name>/feature.ts` (RS9a) or `<name>/feature.ts` (`fields`), by its folder. */
export const manifestPath = (name: string, parts: Record<string, Part> = PARTS, moduleOf?: ReadonlyMap<string, string>) => {
  const folder = parts[name]?.folder ?? 'features'
  if (folder === 'root') return `${name}/feature.ts`
  if (folder === 'modules') return `modules/${moduleOf?.get(name) ?? name}/${name}/feature.ts`
  return `${folder}/${name}/feature.ts`
}

const strings = (node: ts.Expression): string[] | null =>
  ts.isArrayLiteralExpression(node) && node.elements.every(ts.isStringLiteral) ? node.elements.map(element => (element as ts.StringLiteral).text) : null

/** The `table` of each object of an array literal (`policies`, `unguarded`), or null when one has none or it is no literal. */
const tablesOf = (node: ts.Expression): string[] | null => {
  if (!ts.isArrayLiteralExpression(node)) return null
  const tables: string[] = []
  for (const element of node.elements) {
    if (!ts.isObjectLiteralExpression(element)) return null
    const table = element.properties.find((property): property is ts.PropertyAssignment => ts.isPropertyAssignment(property) && ts.isIdentifier(property.name) && property.name.text === 'table')
    if (!table || !ts.isStringLiteral(table.initializer)) return null
    tables.push(table.initializer.text)
  }
  return tables
}

/** The manifest a `feature.ts` declares, or why it can't be read. Only literals are understood: the check never runs the file. */
export function parseManifest(source: string): FeatureManifest | string {
  const sf = ts.createSourceFile('feature.ts', source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS)
  const exported = sf.statements.find((node): node is ts.ExportAssignment => ts.isExportAssignment(node) && !node.isExportEquals)
  const call = exported?.expression
  const object = call && ts.isCallExpression(call) && ts.isIdentifier(call.expression) && call.expression.text === 'defineFeature' ? call.arguments[0] : undefined
  if (!object || !ts.isObjectLiteralExpression(object)) return 'it must be `export default defineFeature({ … })`'
  const manifest: FeatureManifest = { needs: [], tables: [], referenceable: [], policies: [], unguarded: [] }
  const seen = new Set<string>()
  for (const property of object.properties) {
    if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name)) return 'defineFeature takes plain properties (`needs: [...]`)'
    const name = property.name.text
    seen.add(name)
    if (name === 'optional') return '`optional` is gone: a module is switched in `exports/modules.ts` (`always: false`, `switch: true`)'
    else if (name === 'needs' || name === 'tables' || name === 'referenceable') {
      const list = strings(property.initializer)
      if (!list) return `\`${name}\` is an array of string literals`
      manifest[name] = list
    } else if (name === 'policies' || name === 'unguarded') {
      const list = tablesOf(property.initializer)
      if (!list) return `\`${name}\` is an array of object literals, each with a string literal \`table\``
      manifest[name] = list
    } else return `unknown property \`${name}\``
  }
  if (!seen.has('needs') || !seen.has('tables')) return '`needs` and `tables` are required'
  return manifest
}

/**
 * Every way the code breaks its feature manifests, as readable lines, sorted (none is ever accepted). `read` reads the
 * files of `graph`.
 */
export function featureFindings(graph: Graph, read: (file: string) => string, parts: Record<string, Part> = PARTS): string[] {
  const found = new Set<string>()
  const moduleOf = folderModuleOf(graph)
  const manifests = readManifests(graph, read, parts, moduleOf, found)
  manifestFindings(manifests, parts, moduleOf, found)
  needsFindings(graph, read, manifests, parts, moduleOf, found)
  const owners = tableOwners(graph, read)
  tableFindings(manifests, owners, parts, moduleOf, found)
  referenceableFindings(graph, read, manifests, owners, parts, moduleOf, found)
  return [...found].sort()
}

/** Each part's `needs` as its `feature.ts` lists them (none for a part without a readable one). */
export function manifestNeeds(graph: Graph, read: (file: string) => string, parts: Record<string, Part> = PARTS): (part: string) => readonly string[] {
  const manifests = readManifests(graph, read, parts, folderModuleOf(graph), new Set())
  return part => manifests.get(part)?.needs ?? []
}

type Manifests = Map<string, FeatureManifest>
type Owners = ReturnType<typeof tableOwners>
type ModuleOf = ReadonlyMap<string, string>

/** Every part's manifest that can be read; a missing or unreadable one goes into `found`. */
function readManifests(graph: Graph, read: (file: string) => string, parts: Record<string, Part>, moduleOf: ModuleOf, found: Set<string>): Manifests {
  const manifests: Manifests = new Map()
  const files = new Set(graph.files)
  for (const name of Object.keys(parts)) {
    if (!hasManifest(name, parts)) continue
    const path = manifestPath(name, parts, moduleOf)
    if (!files.has(path)) {
      found.add(`${name}: no ${path} (a feature declares itself with defineFeature, kernel/feature.ts)`)
      continue
    }
    const manifest = parseManifest(read(path))
    if (typeof manifest === 'string') found.add(`${path}: ${manifest}`)
    else manifests.set(name, manifest)
  }
  return manifests
}

/** What a manifest gets wrong on its own: needs that are no feature or itself, referenceable tables it doesn't list. */
function manifestFindings(manifests: Manifests, parts: Record<string, Part>, moduleOf: ModuleOf, found: Set<string>): void {
  for (const [name, manifest] of manifests) {
    const path = manifestPath(name, parts, moduleOf)
    for (const need of manifest.needs) {
      if (!hasManifest(need, parts)) found.add(`${path}: needs "${need}", which is no feature (the kernel is every part's)`)
      else if (need === name) found.add(`${path}: needs itself`)
    }
    for (const table of manifest.referenceable) if (!manifest.tables.includes(table)) found.add(`${path}: "${table}" is referenceable but not in tables`)
    for (const table of manifest.policies) if (!manifest.tables.includes(table)) found.add(`${path}: opens "${table}" in policies, which is not in tables`)
    for (const table of manifest.unguarded) {
      if (!manifest.tables.includes(table)) found.add(`${path}: leaves "${table}" unguarded, which is not in tables`)
      else if (!UNGUARDED_TABLES[table]) found.add(`${path}: leaves "${table}" unguarded, which UNGUARDED_TABLES (scripts/architecture/map.ts) does not list: every table is guarded by row-level security`)
    }
  }
}

/** needs: the front doors a feature imports (the door check makes every import of another part one), both ways. */
function needsFindings(graph: Graph, read: (file: string) => string, manifests: Manifests, parts: Record<string, Part>, moduleOf: ModuleOf, found: Set<string>): void {
  const imported = new Map<string, Set<string>>()
  for (const edge of graph.imports) {
    const from = partOf(edge.from), to = partOf(edge.to)
    if (from === to || !manifests.has(from) || !hasManifest(to, parts)) continue
    // A foreign key in a *.sql.ts through the owner's door is no need of the part (decision 0003 point 20.2): since
    // RS9b the team's tables live in the team, and the parts holding a foreign key to a team member don't need it.
    // The edge still counts as an import for the other direction, so a part that does list the need passes.
    const foreignKeyOnly = edgeImportsOnlyTables(graph, read, edge.from, edge.to)
    if (!manifests.get(from)!.needs.includes(to) && !foreignKeyOnly) found.add(`${edge.from} -> ${edge.to}: ${manifestPath(from, parts, moduleOf)} does not list "${to}" in needs`)
    ;(imported.get(from) ?? imported.set(from, new Set()).get(from)!).add(to)
  }
  for (const [name, manifest] of manifests) {
    for (const need of manifest.needs) {
      if (hasManifest(need, parts) && need !== name && !imported.get(name)?.has(need)) found.add(`${manifestPath(name, parts, moduleOf)}: lists "${need}" in needs but imports none of its front doors`)
    }
  }
}

/** tables: declared in the part's *.sql.ts files, or given to it, both ways. */
function tableFindings(manifests: Manifests, owners: Owners, parts: Record<string, Part>, moduleOf: ModuleOf, found: Set<string>): void {
  const owned = new Map<string, Set<string>>()
  for (const [table, { part }] of owners) (owned.get(part) ?? owned.set(part, new Set()).get(part)!).add(table)
  for (const [name, manifest] of manifests) {
    const path = manifestPath(name, parts, moduleOf)
    for (const table of owned.get(name) ?? []) if (!manifest.tables.includes(table)) found.add(`${path}: owns the table "${table}" but does not list it in tables`)
    for (const table of manifest.tables) if (!owned.get(name)?.has(table)) found.add(`${path}: lists the table "${table}" in tables but does not declare it`)
  }
}

/** referenceable: a foreign key from another part's *.sql.ts, and what a front door exports. */
function referenceableFindings(graph: Graph, read: (file: string) => string, manifests: Manifests, owners: Owners, parts: Record<string, Part>, moduleOf: ModuleOf, found: Set<string>): void {
  const referenceable = (table: string) => {
    const owner = owners.get(table)?.part
    return !owner || !manifests.has(owner) || manifests.get(owner)!.referenceable.includes(table)
  }
  for (const { file, table } of foreignKeys(graph, read)) {
    const owner = owners.get(table)?.part
    if (owner && owner !== partOf(file) && !referenceable(table)) found.add(`${file}: foreign key to "${table}" of ${owner}, which ${manifestPath(owner, parts, moduleOf)} does not list in referenceable`)
  }
  for (const door of graph.files) {
    if (!manifests.has(partOf(door)) || !(FRONT_DOORS as readonly string[]).includes(pathInPart(door))) continue
    for (const table of exportedTables(graph, read, door)) {
      if (!referenceable(table)) found.add(`${door}: exports the table "${table}", which ${manifestPath(owners.get(table)!.part, parts, moduleOf)} does not list in referenceable (only referenceable tables leave a part)`)
    }
  }
}

/** The list of core's modules (decision 0019 points 2 and 3), `defineModule` from `kernel/module.ts`. */
export const MODULE_LIST = 'exports/modules.ts'

export interface ModuleManifest {
  name: string
  parts: string[]
  always: boolean
  /** Has its switch (`switch: true`); an always-on module never does. */
  switch: boolean
  /** The console commands the module registers, by name (`apps/api/src/console/<command>.ts`), RS9a. */
  commands?: string[]
}

/** Always-on modules that need switched ones: `{ from: { to: reason } }` (map.ts, ALWAYS_NEEDS_SWITCHED). */
export type AlwaysNeedsSwitched = Readonly<Record<string, Readonly<Record<string, string>>>>

/** How `exports/modules.ts` declares the list. */
const MODULES_SHAPE = 'it must be `export const MODULES: readonly ModuleManifest[] = [defineModule({ … }), …]`'

/**
 * The modules `exports/modules.ts` lists (`export const MODULES: readonly ModuleManifest[] = [defineModule({ name,
 * parts, always }), …]`), or why they can't be read. Only literals are understood: the check never runs the file.
 */
export function parseModules(source: string): ModuleManifest[] | string {
  const sf = ts.createSourceFile(MODULE_LIST, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const statement = sf.statements.find((node): node is ts.VariableStatement => ts.isVariableStatement(node)
    && node.declarationList.declarations.some(each => ts.isIdentifier(each.name) && each.name.text === 'MODULES'))
  const declaration = statement?.declarationList.declarations.find(each => ts.isIdentifier(each.name) && each.name.text === 'MODULES')
  const exported = !!statement?.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)
  const constant = !!statement && (statement.declarationList.flags & ts.NodeFlags.Const) !== 0
  const typed = declaration?.type?.getText(sf).replace(/\s+/g, ' ') === 'readonly ModuleManifest[]'
  const list = declaration?.initializer
  if (!exported || !constant || !typed || !list || !ts.isArrayLiteralExpression(list)) return MODULES_SHAPE
  const modules: ModuleManifest[] = []
  for (const element of list.elements) {
    const object = ts.isCallExpression(element) && ts.isIdentifier(element.expression) && element.expression.text === 'defineModule' ? element.arguments[0] : undefined
    if (!object || !ts.isObjectLiteralExpression(object)) return 'each module is `defineModule({ name, parts, always })`'
    const module: Partial<ModuleManifest> = { switch: false }
    const seen = new Set<string>()
    for (const property of object.properties) {
      if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name)) return 'defineModule takes plain properties (`parts: [...]`)'
      const name = property.name.text, value = property.initializer
      if (seen.has(name)) return `\`${name}\` is given twice in one module`
      seen.add(name)
      if (name === 'name' && ts.isStringLiteral(value)) module.name = value.text
      else if (name === 'parts' && strings(value)) module.parts = strings(value)!
      else if (name === 'always' && (value.kind === ts.SyntaxKind.TrueKeyword || value.kind === ts.SyntaxKind.FalseKeyword)) module.always = value.kind === ts.SyntaxKind.TrueKeyword
      else if (name === 'switch' && value.kind === ts.SyntaxKind.TrueKeyword) module.switch = true
      else if (name === 'commands' && strings(value)) module.commands = strings(value)!
      else return `\`${name}\` is not a module's \`name\` (a string), \`parts\` (an array of strings), \`always\` (true or false), \`switch\` (true or left out) or \`commands\` (an array of strings, left out)`
    }
    if (module.name === undefined || module.parts === undefined || module.always === undefined) return '`name`, `parts` and `always` are required'
    modules.push(module as ModuleManifest)
  }
  return modules
}

/**
 * Every way the code and the map break the module list, as readable lines, sorted (none is ever accepted):
 * - every part but the kernel and the entry points is in exactly one module, and a module lists only such parts;
 * - since RS9a the part-to-module map is read from the folder: a part in `modules/<module>/<part>/` is in `<module>`,
 *   and the manifest's `parts` lists must say the same (the manifest keeps naming them, for this test);
 * - an always-on module has no switch (`switch: true`), so no row in `module_switches` is ever read for it (the kernel's
 *   `isSwitchableModule` refuses it) and no part of it declares `optional` (`parseManifest` refuses that);
 * - an always-on module needs a switched one (a part's `feature.ts` lists a part of it in `needs`) only where
 *   `exceptions` names the pair with a reason, and every pair `exceptions` names is still needed (the list only shrinks).
 * Which imports a part may make is the feature manifests' check (`featureFindings`): a module enters another only
 * through the front doors its parts' `needs` name. `read` reads the files of `graph`.
 */
export function moduleFindings(graph: Graph, read: (file: string) => string, parts: Record<string, Part> = PARTS, exceptions: AlwaysNeedsSwitched = ALWAYS_NEEDS_SWITCHED): string[] {
  if (!graph.files.includes(MODULE_LIST)) return [`${MODULE_LIST}: missing (core's modules are listed there with defineModule, kernel/module.ts)`]
  const modules = parseModules(read(MODULE_LIST))
  if (typeof modules === 'string') return [`${MODULE_LIST}: ${modules}`]
  const found = new Set<string>()
  const folderMap = folderModuleOf(graph)
  const moduleOf = new Map<string, ModuleManifest>()
  const names = new Set<string>()
  for (const module of modules) {
    if (names.has(module.name)) found.add(`${MODULE_LIST}: the module "${module.name}" is listed twice`)
    names.add(module.name)
    if (!module.parts.length) found.add(`${MODULE_LIST}: the module "${module.name}" has no parts`)
    if (module.always && module.switch) found.add(`${MODULE_LIST}: the module "${module.name}" is always on, so it has no switch (take out \`switch: true\`, or make it \`always: false\`)`)
    for (const part of module.parts) {
      if (!hasManifest(part, parts)) found.add(`${MODULE_LIST}: the module "${module.name}" lists "${part}", which is no part of a module (the kernel and the entry points are in none)`)
      else if (moduleOf.has(part)) found.add(`${MODULE_LIST}: "${part}" is in two modules, "${moduleOf.get(part)!.name}" and "${module.name}"`)
      else moduleOf.set(part, module)
    }
  }
  for (const part of Object.keys(parts)) if (hasManifest(part, parts) && !moduleOf.has(part)) found.add(`${MODULE_LIST}: "${part}" is in no module`)
  // The folder is the map (RS9a): a part under modules/<module>/<part>/ must be listed in that module, and a part
  // mapped to modules/ must have its folder there.
  for (const [part, module] of folderMap) {
    const listed = moduleOf.get(part)
    if (!listed) found.add(`${MODULE_LIST}: the part "${part}" lives in modules/${module}/${part}/ but is in no module's parts`)
    else if (listed.name !== module) found.add(`${MODULE_LIST}: the part "${part}" lives in modules/${module}/${part}/ but the module "${listed.name}" lists it`)
  }
  for (const [part, { folder }] of Object.entries(parts)) {
    if (folder === 'modules' && hasManifest(part, parts) && !folderMap.has(part)) found.add(`map.ts maps "${part}" to modules/, but no modules/<module>/${part}/ folder holds it`)
  }
  // The authoritative part-to-module map: the folder where there is one, the manifest elsewhere.
  for (const [part, module] of folderMap) {
    const manifest = moduleOf.get(part)
    if (manifest) moduleOf.set(part, { ...manifest, name: module })
  }
  const manifests = readManifests(graph, read, parts, folderMap, new Set())
  // Always-on to switched: the pairs the parts' needs make, with the parts that make them.
  const needed = new Map<string, string[]>()
  for (const [part, manifest] of manifests) {
    const from = moduleOf.get(part)
    if (!from?.always) continue
    for (const need of manifest.needs) {
      const to = moduleOf.get(need)
      if (!to || to === from || to.always) continue
      const key = `${from.name} -> ${to.name}`
      needed.set(key, [...needed.get(key) ?? [], `${part} needs ${need}`])
    }
  }
  for (const [key, why] of needed) {
    const [from, to] = key.split(' -> ') as [string, string]
    if (!exceptions[from]?.[to]) found.add(`${key}: the always-on module "${from}" needs the switched module "${to}" (${why.join(', ')}); invert it (a registration "${to}" makes, or an event on the bus): ALWAYS_NEEDS_SWITCHED only shrinks`)
  }
  for (const [from, targets] of Object.entries(exceptions)) {
    for (const [to, reason] of Object.entries(targets)) {
      const key = `${from} -> ${to}`
      if (!needed.has(key)) found.add(`ALWAYS_NEEDS_SWITCHED: "${key}" is no longer an always-on module needing a switched one; take it out (the list only shrinks)`)
      else if (!reason.trim()) found.add(`ALWAYS_NEEDS_SWITCHED: "${key}" gives no reason`)
    }
  }
  return [...found].sort()
}
