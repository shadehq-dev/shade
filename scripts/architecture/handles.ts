import ts from 'typescript'
import { fileReader, partOf, pathInPart, readGraph, resolveIn, SHADE_ROOT, type Graph } from './graph.ts'
import { ASSEMBLERS, ENTRY_POINTS, FRONT_DOORS, KERNEL } from './map.ts'

/*
 * Front doors take a context (decision 0019 point 8.1): a function another part calls runs its statements as its own
 * module, through the module's `db(ctx)`, so it takes the caller's context and never the caller's handle. A handle
 * passed in would run the callee's statements under the caller's owner. This lists every function a part's front door
 * (`index.ts`, `shared/index.ts`, `server/index.ts`) exports, through any re-export, whose first parameter is a
 * `Database`, a `Tx` or a `DbOrTx` (or a type parameter bound by one). The kernel's files and the entry points are left
 * out: they are no module's front door. Read with the parser, no type checking.
 *
 *   node scripts/architecture/handles.ts   → prints the list, one `door: name(first parameter) ← declared in` a line
 */

const HANDLE_TYPES = new Set(['Database', 'Tx', 'DbOrTx'])

interface Declared {
  /** The first parameter as written: `db: DbOrTx`. */
  first: string
  handle: boolean
}

interface Module {
  /** Functions declared here, by local name. */
  functions: Map<string, Declared>
  /** Names this file exports that it declares itself, by exported name → local name. */
  local: Map<string, string>
  /** Exported name → where it comes from (`export { a as b } from`, or an imported name exported again). */
  named: Map<string, { spec: string, name: string }>
  stars: string[]
}

const exported = (node: ts.Node) => ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some(each => each.kind === ts.SyntaxKind.ExportKeyword)

function handleType(type: ts.TypeNode | undefined, constraints: ReadonlyMap<string, ts.TypeNode | undefined>): boolean {
  if (!type) return false
  if (ts.isParenthesizedTypeNode(type)) return handleType(type.type, constraints)
  if (ts.isUnionTypeNode(type)) return type.types.some(each => handleType(each, constraints))
  if (!ts.isTypeReferenceNode(type) || !ts.isIdentifier(type.typeName)) return false
  const name = type.typeName.text
  if (HANDLE_TYPES.has(name)) return true
  return constraints.has(name) && handleType(constraints.get(name), new Map())
}

function declared(fn: ts.SignatureDeclarationBase, source: ts.SourceFile): Declared | null {
  const [first] = fn.parameters
  if (!first) return null
  const constraints = new Map((fn.typeParameters ?? []).map(each => [each.name.text, each.constraint] as const))
  return { first: first.getText(source).replace(/\s+/g, ' '), handle: handleType(first.type, constraints) }
}

function parse(text: string): Module {
  const source = ts.createSourceFile('x.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const mod: Module = { functions: new Map(), local: new Map(), named: new Map(), stars: [] }
  const imports = new Map<string, { spec: string, name: string }>()
  const locals: ts.NamedExports[] = []
  const addFunction = (name: string, fn: ts.SignatureDeclarationBase) => {
    const found = declared(fn, source)
    // An overload or the implementation: one with a handle first is enough.
    if (found && (!mod.functions.get(name)?.handle)) mod.functions.set(name, found)
  }
  for (const node of source.statements) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const bindings = node.importClause?.namedBindings
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) imports.set(element.name.text, { spec: node.moduleSpecifier.text, name: (element.propertyName ?? element.name).text })
      }
    } else if (ts.isExportDeclaration(node)) {
      if (node.isTypeOnly) continue
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        if (!node.exportClause) mod.stars.push(node.moduleSpecifier.text)
        else if (ts.isNamedExports(node.exportClause)) {
          for (const element of node.exportClause.elements) if (!element.isTypeOnly) mod.named.set(element.name.text, { spec: node.moduleSpecifier.text, name: (element.propertyName ?? element.name).text })
        }
      } else if (node.exportClause && ts.isNamedExports(node.exportClause)) locals.push(node.exportClause)
    } else if (ts.isFunctionDeclaration(node) && node.name) {
      addFunction(node.name.text, node)
      if (exported(node)) mod.local.set(node.name.text, node.name.text)
    } else if (ts.isVariableStatement(node)) {
      for (const declaration of node.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) continue
        const init = declaration.initializer
        if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) addFunction(declaration.name.text, init)
        if (exported(node)) mod.local.set(declaration.name.text, declaration.name.text)
      }
    }
  }
  for (const clause of locals) {
    for (const element of clause.elements) {
      if (element.isTypeOnly) continue
      const local = (element.propertyName ?? element.name).text
      const bound = imports.get(local)
      if (bound) mod.named.set(element.name.text, bound)
      else mod.local.set(element.name.text, local)
    }
  }
  return mod
}

/** A front door's function that takes a database handle first. */
export interface HandleExport {
  /** The front door, relative to `shade/`. */
  door: string
  /** The name the door exports it under. */
  name: string
  /** The file that declares it, relative to `shade/`. */
  declaredIn: string
  /** The first parameter as written. */
  first: string
}

/** Whether `file` is a module's front door: a part's `index.ts`, `shared/index.ts` or `server/index.ts`, not the kernel's or an entry point's. */
export function isModuleDoor(file: string): boolean {
  const part = partOf(file)
  return part !== KERNEL && !ASSEMBLERS.includes(part) && (FRONT_DOORS as readonly string[]).includes(pathInPart(file))
}

/** A function the kernel or an entry point imports from inside a module (no front door) that takes a handle first. */
export interface DeepHandleImport {
  /** The kernel's or the entry point's file that imports it, relative to `shade/`. */
  importer: string
  /** The name it imports. */
  name: string
  /** The file that declares it, relative to `shade/`. */
  declaredIn: string
  first: string
}

/** Whether `file` is inside a module: a part that is neither the kernel nor an entry point. */
const inModule = (file: string) => partOf(file) !== KERNEL && !ENTRY_POINTS.includes(partOf(file))

/** Every function a module's front door exports whose first parameter is a database handle, sorted by door and name. */
export function handleExports(graph: Graph, read: (file: string) => string): HandleExport[] {
  return handleFindings(graph, read).exports
}

/**
 * Every function the kernel or an entry point imports (or re-exports) straight from a module's file that is no front
 * door, whose first parameter is a database handle: such an import reaches past the module's door, so it is held to the
 * same rule, sorted by importer and name.
 */
export function deepHandleImports(graph: Graph, read: (file: string) => string): DeepHandleImport[] {
  return handleFindings(graph, read).deep
}

function handleFindings(graph: Graph, read: (file: string) => string): { exports: HandleExport[], deep: DeepHandleImport[] } {
  const files = new Set(graph.files)
  const modules = new Map<string, Module>()
  const moduleOf = (file: string) => {
    let mod = modules.get(file)
    if (!mod) modules.set(file, mod = parse(read(file)))
    return mod
  }
  /** Where `name`, as `file` exports it, is declared as a function, followed through re-exports. */
  const origin = (file: string, name: string, seen = new Set<string>()): { file: string, fn: Declared } | null => {
    const key = `${file}#${name}`
    if (seen.has(key)) return null
    seen.add(key)
    const mod = moduleOf(file)
    const local = mod.local.get(name)
    if (local !== undefined) {
      const fn = mod.functions.get(local)
      return fn ? { file, fn } : null
    }
    const via = mod.named.get(name)
    if (via) {
      const target = resolveIn(files, file, via.spec)
      return target ? origin(target, via.name, seen) : null
    }
    for (const star of mod.stars) {
      const target = resolveIn(files, file, star)
      const found = target ? origin(target, name, seen) : null
      if (found) return found
    }
    return null
  }
  /** Every name `file` exports, through `export *`. */
  const namesOf = (file: string, seen = new Set<string>()): Set<string> => {
    const names = new Set<string>()
    if (seen.has(file)) return names
    seen.add(file)
    const mod = moduleOf(file)
    for (const name of [...mod.local.keys(), ...mod.named.keys()]) names.add(name)
    for (const star of mod.stars) {
      const target = resolveIn(files, file, star)
      if (target) for (const name of namesOf(target, seen)) names.add(name)
    }
    return names
  }
  const found: HandleExport[] = []
  for (const door of graph.files) {
    if (!door.endsWith('.ts') || !isModuleDoor(door)) continue
    for (const name of namesOf(door)) {
      const at = origin(door, name)
      if (at?.fn.handle) found.push({ door, name, declaredIn: at.file, first: at.fn.first })
    }
  }
  const deep: DeepHandleImport[] = []
  for (const importer of graph.files) {
    if (!importer.endsWith('.ts') || inModule(importer)) continue
    const source = ts.createSourceFile(importer, read(importer), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    for (const node of source.statements) {
      if (!(ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) || !node.moduleSpecifier || !ts.isStringLiteral(node.moduleSpecifier)) continue
      const target = resolveIn(files, importer, node.moduleSpecifier.text)
      if (!target || !inModule(target) || isModuleDoor(target)) continue
      let names: string[]
      if (ts.isImportDeclaration(node)) {
        const bindings = node.importClause?.isTypeOnly ? undefined : node.importClause?.namedBindings
        names = bindings && ts.isNamedImports(bindings) ? bindings.elements.filter(each => !each.isTypeOnly).map(each => (each.propertyName ?? each.name).text) : []
      } else if (node.isTypeOnly) names = []
      else if (!node.exportClause) names = [...namesOf(target)]
      else names = ts.isNamedExports(node.exportClause) ? node.exportClause.elements.filter(each => !each.isTypeOnly).map(each => (each.propertyName ?? each.name).text) : []
      for (const name of names) {
        const at = origin(target, name)
        if (at?.fn.handle) deep.push({ importer, name, declaredIn: at.file, first: at.fn.first })
      }
    }
  }
  return {
    exports: found.sort((a, b) => a.door.localeCompare(b.door) || a.name.localeCompare(b.name)),
    deep: deep.sort((a, b) => a.importer.localeCompare(b.importer) || a.name.localeCompare(b.name))
  }
}

/** Why a front door may not take a handle. */
export const NO_HANDLE_EXPORTS = 'A module\'s front door takes the caller\'s context, never its database handle (decision 0019 point 8.1): take `ctx` and run the statements through the module\'s own `db(ctx)` (`server/data.ts`), so they run as the module; callers pass `ctx`, or `withDb(ctx, tx)` inside a transaction.'

if (import.meta.main) {
  const { exports: found, deep } = handleFindings(readGraph(SHADE_ROOT), fileReader(SHADE_ROOT))
  for (const each of found) console.info(`${each.door}: ${each.name}(${each.first})${each.declaredIn === each.door ? '' : ` ← ${each.declaredIn}`}`)
  console.info(`${found.length} front-door functions take a database handle first`)
  for (const each of deep) console.info(`${each.importer}: ${each.name}(${each.first}) ← ${each.declaredIn}`)
  console.info(`${deep.length} functions the kernel and the entry points import from inside a module take a database handle first`)
}
