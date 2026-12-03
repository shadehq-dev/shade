import ts from 'typescript'
import { parseModules, MODULE_LIST } from './features.ts'
import { partOf, pathInPart, resolveIn, type Graph } from './graph.ts'
import { ENTRY_POINTS, FRONT_DOORS, KERNEL, PLUGIN_SCOPERS } from './map.ts'

/*
 * A module reaches the database through its own handle (decision 0019 point 8.1): in a module's code (a part that is
 * neither the kernel nor an entry point; tests are left out), statements run through `db(ctx)` from the part's own
 * `server/data.ts`, which is `moduleData(<its module>)`. So, in a module's code:
 * - no `.db` is read off a context or anything else (`ctx.db`, `const { db } = ctx`) but to hand it straight to
 *   `pluginDb(…)`, which scopes it to a plugin: the files that still do are listed
 *   in UNSCOPED_FILES (scripts/architecture/map.ts), which only shrinks;
 * - no other part's `server/data.ts` is imported: another module's accessor would run the statements as that module;
 * - `moduleData(` is called only in the part's own `server/data.ts`, with its module's name written out, and only that
 *   file imports a value from `kernel/data/module-data.ts` (types such as `DataContext` may be imported anywhere);
 * - `scopedDb` (`kernel/data/scoped.ts`) is not imported: a module never picks another owner for a handle;
 * - nothing sends on a value of the part's `server/data.ts` (`db`, `own`, a namespace of it): no re-export from it, no
 *   export of a name bound to it, so no `export *` chain carries it to a front door; and a front door does not re-export
 *   any `db`: another part reaching it would run its statements as this module;
 * - `pluginDb` and `pluginCallback` (`kernel/context.ts`) are imported only by the files PLUGIN_SCOPERS (`map.ts`) lists,
 *   the ones that take a plugin's callback;
 * - neither `kernel/data/scoped.ts` nor (outside `server/data.ts`) `kernel/data/module-data.ts` is loaded with a
 *   literal dynamic `import()`.
 */

/** The kernel file that makes a module's accessor. */
export const MODULE_DATA = 'kernel/data/module-data.ts'
/** The kernel file that scopes a handle to an owner. */
export const SCOPED = 'kernel/data/scoped.ts'
/** The kernel file whose `pluginDb` and `pluginCallback` scope a handle to a plugin. */
export const CONTEXT = 'kernel/context.ts'

/** Where a part's accessor lives, inside the part. */
export const DATA_FILE = 'server/data.ts'

const lineOf = (source: ts.SourceFile, node: ts.Node) => `${source.fileName}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`

/** Whether `file` is a module's code: a part that is neither the kernel nor an entry point. */
export const isModuleCode = (file: string): boolean => file.endsWith('.ts') && partOf(file) !== KERNEL && !ENTRY_POINTS.includes(partOf(file))

/** Whether a destructuring takes apart `moduleData(…)`: the accessor itself, `export const { db } = moduleData('x')`. */
const madeByModuleData = (pattern: ts.ObjectBindingPattern): boolean => {
  const declaration = pattern.parent
  return ts.isVariableDeclaration(declaration) && !!declaration.initializer && ts.isCallExpression(declaration.initializer)
    && ts.isIdentifier(declaration.initializer.expression) && declaration.initializer.expression.text === 'moduleData'
}

/**
 * What `text` (the module file `file`, relative to `shade/`) does around its module's handle: `handles` lists each `.db`
 * read, `crossed` each import of another part's accessor and each `moduleData(` call that is not the part's own
 * `server/data.ts` naming `module`.
 */
export function moduleDataUses(file: string, text: string, files: Set<string>, module: string | undefined): { handles: string[], crossed: string[] } {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const handles: string[] = []
  const crossed: string[] = []
  const part = partOf(file)
  const door = (FRONT_DOORS as readonly string[]).includes(pathInPart(file))
  const isData = (target: string | null | undefined) => !!target && pathInPart(target) === DATA_FILE && partOf(target) !== KERNEL
  // The names this file binds to a value of a part's accessor file (`db`, `own`, a namespace of it): none is sent on.
  const fromData = new Set<string>()
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || !isData(resolveIn(files, file, statement.moduleSpecifier.text))) continue
    const clause = statement.importClause
    if (!clause || clause.isTypeOnly) continue
    if (clause.name) fromData.add(clause.name.text)
    const bindings = clause.namedBindings
    if (bindings && ts.isNamespaceImport(bindings)) fromData.add(bindings.name.text)
    else if (bindings) for (const each of bindings.elements) if (!each.isTypeOnly) fromData.add(each.name.text)
  }
  const sendsData = (expression: ts.Expression | undefined): boolean => !!expression && (
    (ts.isIdentifier(expression) && fromData.has(expression.text))
    || (ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression) && fromData.has(expression.expression.text)))
  const exported = (node: ts.Node) => ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some(each => each.kind === ts.SyntaxKind.ExportKeyword)
  const visit = (node: ts.Node): void => {
    if (ts.isVariableStatement(node) && exported(node) && node.declarationList.declarations.some(each => sendsData(each.initializer))) crossed.push(lineOf(source, node))
    if (ts.isExportAssignment(node) && sendsData(node.expression)) crossed.push(lineOf(source, node))
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [specifier] = node.arguments
      const target = specifier && ts.isStringLiteralLike(specifier) ? resolveIn(files, file, specifier.text) : undefined
      if (target === SCOPED || (target === MODULE_DATA && pathInPart(file) !== DATA_FILE)) crossed.push(lineOf(source, node))
    }
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const target = resolveIn(files, file, node.moduleSpecifier.text)
      const values = valueNames(node)
      if (target && pathInPart(target) === DATA_FILE && partOf(target) !== KERNEL && partOf(target) !== part) crossed.push(lineOf(source, node))
      else if (target === MODULE_DATA && pathInPart(file) !== DATA_FILE && values.length > 0) crossed.push(lineOf(source, node))
      else if (target === SCOPED && (values.includes('scopedDb') || values.includes('*'))) crossed.push(lineOf(source, node))
      else if (target === CONTEXT && ['pluginDb', 'pluginCallback', '*'].some(name => values.includes(name)) && !PLUGIN_SCOPERS.includes(file)) crossed.push(lineOf(source, node))
      else if (ts.isExportDeclaration(node) && values.length > 0 && isData(target)) crossed.push(lineOf(source, node))
      else if (door && ts.isExportDeclaration(node) && values.includes('db')) crossed.push(lineOf(source, node))
    } else if (ts.isExportDeclaration(node) && !node.moduleSpecifier && node.exportClause && ts.isNamedExports(node.exportClause)
      && (node.exportClause.elements.some(each => !each.isTypeOnly && fromData.has((each.propertyName ?? each.name).text)) || (door && valueNames(node).includes('db')))) {
      crossed.push(lineOf(source, node))
    } else if (ts.isPropertyAccessExpression(node) && node.name.text === 'db' && !scopedToPlugin(node)) {
      handles.push(lineOf(source, node))
    } else if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent) && (node.propertyName ?? node.name).getText(source) === 'db' && !madeByModuleData(node.parent)) {
      handles.push(lineOf(source, node))
    } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'moduleData') {
      const [name] = node.arguments
      const own = pathInPart(file) === DATA_FILE && node.arguments.length === 1 && !!name && ts.isStringLiteral(name) && name.text === module
      if (!own) crossed.push(lineOf(source, node))
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { handles, crossed }
}

/** Whether `node` is the handle handed straight to `pluginDb(…)`: rescoped to the plugin, never used as it is. */
const scopedToPlugin = (node: ts.Expression): boolean => ts.isCallExpression(node.parent) && node.parent.arguments[0] === node
  && ts.isIdentifier(node.parent.expression) && node.parent.expression.text === 'pluginDb'

/** The value names an import or export statement brings in or sends on (`*` for a whole module), types left out. */
function valueNames(node: ts.ImportDeclaration | ts.ExportDeclaration): string[] {
  if (ts.isImportDeclaration(node)) {
    const clause = node.importClause
    if (!clause || clause.isTypeOnly) return []
    const names = clause.name ? ['default'] : []
    const bindings = clause.namedBindings
    if (bindings && ts.isNamespaceImport(bindings)) return [...names, '*']
    if (bindings) names.push(...bindings.elements.filter(each => !each.isTypeOnly).map(each => (each.propertyName ?? each.name).text))
    return names
  }
  if (node.isTypeOnly) return []
  if (!node.exportClause) return ['*']
  if (!ts.isNamedExports(node.exportClause)) return ['*']
  return node.exportClause.elements.filter(each => !each.isTypeOnly).flatMap(each => [...new Set([(each.propertyName ?? each.name).text, each.name.text])])
}

/**
 * Every module file's use of a handle: `unscoped` lists the files that read `.db` (held against UNSCOPED_FILES),
 * `crossed` the `file:line` of each import of another part's accessor or `moduleData(` call outside the part's own one.
 */
export function moduleDataFindings(graph: Graph, read: (file: string) => string): { unscoped: string[], crossed: string[] } {
  const modules = parseModules(read(MODULE_LIST))
  if (typeof modules === 'string') return { unscoped: [], crossed: [`${MODULE_LIST}: ${modules}`] }
  const moduleOf = new Map(modules.flatMap(module => module.parts.map(part => [part, module.name] as const)))
  const files = new Set(graph.files)
  const unscoped: string[] = []
  const crossed: string[] = []
  for (const file of graph.files) {
    if (!isModuleCode(file)) continue
    const found = moduleDataUses(file, read(file), files, moduleOf.get(partOf(file)))
    if (found.handles.length > 0) unscoped.push(file)
    crossed.push(...found.crossed)
  }
  return { unscoped: unscoped.sort(), crossed: crossed.sort() }
}

/** Why a module reaches the database only through its own handle. */
export const OWN_HANDLE_ONLY = 'A module reaches the database through its own handle (decision 0019 point 8.1): `db(ctx)` from the part\'s own `server/data.ts` (`export const { db } = moduleData(\'<its module>\')`), never `ctx.db` and never another part\'s accessor, so its statements run as its module.'
