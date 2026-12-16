import ts from 'typescript'
import { partOf, resolveIn, type Graph } from './graph.ts'
import { PARTS, TABLE_GATHERERS, TABLE_OWNERS, type Part } from './map.ts'

/*
 * The table check (decision 0003, point 20.2): a table belongs to the part whose `*.sql.ts` declares it
 * (`export const x = pgTable(...)`), and only that part reads, writes or joins it. An import of another part's table
 * by name, through any path (the front doors re-export tables, so the name is followed through `export … from`,
 * `export *` and `import` + `export` to the file that declares it), in a file that is not a `*.sql.ts` is a finding.
 * Foreign keys from another part's `*.sql.ts` stay allowed, and so does importing from `exports/tables.ts` (TABLE_GATHERERS). The kernel's tables are the
 * kernel's: a feature that imports one is a finding too, except the two TABLE_OWNERS gives to the team.
 */

interface Module {
  /** Tables this file declares. */
  tables: Set<string>
  /** Exported name → where it comes from (`export { a as b } from`, or an imported name exported again). */
  named: Map<string, { spec: string, name: string }>
  /** Specifiers of `export * from`. */
  stars: string[]
  /** `import { name } from spec` of this file, by local name. */
  imports: Map<string, { spec: string, name: string }>
}

const isTableCall = (init: ts.Expression | undefined) =>
  !!init && ts.isCallExpression(init) && ts.isIdentifier(init.expression) && init.expression.text === 'pgTable'

function parse(source: string): Module {
  const sf = ts.createSourceFile('x.ts', source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS)
  const mod: Module = { tables: new Set(), named: new Map(), stars: [], imports: new Map() }
  const locals: ts.NamedExports[] = []
  for (const node of sf.statements) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const bindings = node.importClause?.namedBindings
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) mod.imports.set(element.name.text, { spec: node.moduleSpecifier.text, name: (element.propertyName ?? element.name).text })
      }
    } else if (ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        if (!node.exportClause) mod.stars.push(node.moduleSpecifier.text)
        else if (ts.isNamedExports(node.exportClause)) {
          for (const element of node.exportClause.elements) mod.named.set(element.name.text, { spec: node.moduleSpecifier.text, name: (element.propertyName ?? element.name).text })
        }
      } else if (node.exportClause && ts.isNamedExports(node.exportClause)) locals.push(node.exportClause)
    } else if (ts.isVariableStatement(node) && node.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) {
      for (const declaration of node.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && isTableCall(declaration.initializer)) mod.tables.add(declaration.name.text)
      }
    }
  }
  for (const clause of locals) {
    for (const element of clause.elements) {
      const bound = mod.imports.get((element.propertyName ?? element.name).text)
      if (bound) mod.named.set(element.name.text, bound)
    }
  }
  return mod
}

/** Every table, by name, with the part and file that declare it. Names are unique across core. */
export function tableOwners(graph: Graph, read: (file: string) => string): Map<string, { part: string, file: string }> {
  const owners = new Map<string, { part: string, file: string }>()
  for (const file of graph.files) {
    if (!file.endsWith('.sql.ts')) continue
    for (const name of parse(read(file)).tables) owners.set(name, { part: TABLE_OWNERS[name] ?? partOf(file), file })
  }
  return owners
}

/** Looks tables up through the re-exports of the files of `graph`, reading each file once. */
function resolver(graph: Graph, read: (file: string) => string) {
  const files = new Set(graph.files)
  const modules = new Map<string, Module>()
  const moduleOf = (file: string) => {
    let mod = modules.get(file)
    if (!mod) modules.set(file, mod = parse(read(file)))
    return mod
  }
  /** The `*.sql.ts` that declares `name` as exported by `file` (and the table's own name there), followed through re-exports. */
  const declaredIn = (file: string, name: string, seen = new Set<string>()): { file: string, table: string } | null => {
    const key = `${file}#${name}`
    if (seen.has(key)) return null
    seen.add(key)
    const mod = moduleOf(file)
    if (mod.tables.has(name)) return file.endsWith('.sql.ts') ? { file, table: name } : null
    const via = mod.named.get(name)
    if (via) {
      const target = resolveIn(files, file, via.spec)
      return target ? declaredIn(target, via.name, seen) : null
    }
    for (const star of mod.stars) {
      const target = resolveIn(files, file, star)
      const found = target ? declaredIn(target, name, seen) : null
      if (found) return found
    }
    return null
  }
  return { files, moduleOf, declaredIn }
}

/**
 * Imports of another part's table in a file that is no `*.sql.ts`, as `file -> table (owner)`, sorted. An import
 * that crosses the kernel's boundary already (the kernel importing a module's table) is the boundary check's, not repeated.
 */
export function tableImports(graph: Graph, read: (file: string) => string, parts: Record<string, Part> = PARTS, mayUse: (from: string, to: string) => boolean = () => true): string[] {
  const { files, moduleOf, declaredIn } = resolver(graph, read)
  const found = new Set<string>()
  for (const file of graph.files) {
    if (file.endsWith('.sql.ts')) continue
    const from = partOf(file)
    if (!parts[from]) continue
    for (const [, { spec, name }] of moduleOf(file).imports) {
      const target = resolveIn(files, file, spec)
      if (!target || TABLE_GATHERERS.includes(target)) continue
      const origin = declaredIn(target, name)?.file
      if (!origin) continue
      const owner = TABLE_OWNERS[name] ?? partOf(origin)
      if (owner === from) continue
      const entered = partOf(target)
      if (entered !== from && parts[entered] && !mayUse(from, entered)) continue
      found.add(`${file} -> ${name} (${owner})`)
    }
  }
  return [...found].sort()
}

/**
 * Whether the edge `from -> to` carries only table references: `from` is a `*.sql.ts` and every name it imports from
 * `to` resolves, through re-exports, to a `pgTable` declaration. Such an edge is a foreign key, which decision 0003
 * point 20.2 allows across parts — and across the team/accounts wall, whose sides never import each other's code.
 */
export function edgeImportsOnlyTables(graph: Graph, read: (file: string) => string, from: string, to: string): boolean {
  if (!from.endsWith('.sql.ts')) return false
  const { files, moduleOf, declaredIn } = resolverCached(graph, read)
  let any = false
  for (const [, { spec, name }] of moduleOf(from).imports) {
    if (resolveIn(files, from, spec) !== to) continue
    any = true
    const origin = declaredIn(to, name)
    if (!origin || !origin.file.endsWith('.sql.ts')) return false
  }
  return any
}

/** `resolver` cached per graph: the checks call it for every edge, and it parses every file. */
const resolverCache = new WeakMap<Graph, ReturnType<typeof resolver>>()
function resolverCached(graph: Graph, read: (file: string) => string) {
  let cached = resolverCache.get(graph)
  if (!cached) resolverCache.set(graph, cached = resolver(graph, read))
  return cached
}

/** The tables a front door exports, by the table's own name, through any re-export (`export * from`, `export { a as b } from`). */
export function exportedTables(graph: Graph, read: (file: string) => string, door: string): string[] {
  const { files, moduleOf, declaredIn } = resolver(graph, read)
  const found = new Set<string>()
  const seen = new Set<string>()
  const visit = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    const mod = moduleOf(file)
    for (const name of [...mod.tables, ...mod.named.keys()]) {
      const table = declaredIn(file, name)?.table
      if (table) found.add(table)
    }
    for (const star of mod.stars) {
      const target = resolveIn(files, file, star)
      if (target) visit(target)
    }
  }
  visit(door)
  return [...found].sort()
}

/** The foreign keys of the `*.sql.ts` files (`.references(() => t.id)`, `foreignColumns: [t.id]`) that point at an imported table: the file and the table's own name. */
export function foreignKeys(graph: Graph, read: (file: string) => string): { file: string, table: string }[] {
  const { files, moduleOf, declaredIn } = resolver(graph, read)
  const found: { file: string, table: string }[] = []
  for (const file of graph.files) {
    if (!file.endsWith('.sql.ts')) continue
    const imports = moduleOf(file).imports
    const target = (node: ts.Node | undefined) => {
      if (!node || !ts.isPropertyAccessExpression(node) || !ts.isIdentifier(node.expression)) return
      const bound = imports.get(node.expression.text)
      const from = bound && resolveIn(files, file, bound.spec)
      const origin = from ? declaredIn(from, bound.name) : null
      if (origin) found.push({ file, table: origin.table })
    }
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'references') {
        const arrow = node.arguments[0]
        if (arrow && ts.isArrowFunction(arrow)) target(arrow.body)
      } else if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === 'foreignColumns' && ts.isArrayLiteralExpression(node.initializer)) {
        node.initializer.elements.forEach(target)
      }
      ts.forEachChild(node, visit)
    }
    visit(ts.createSourceFile('x.ts', read(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS))
  }
  return found
}
