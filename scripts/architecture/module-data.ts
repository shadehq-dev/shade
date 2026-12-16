import ts from 'typescript'
import { MODULE_LIST, moduleOfParts } from './features.ts'
import { partOf, pathInPart, resolveIn, type Graph } from './graph.ts'
import { ENTRY_POINTS, FRONT_DOORS, KERNEL, PLUGIN_SCOPERS } from './map.ts'

/*
 * A module reaches the database through its own handle (decision 0019 point 8.1): in a module's code (a part that is
 * neither the kernel nor an entry point; tests are left out), statements run through `db(ctx)` from the part's own
 * `server/data.ts`, which is `moduleData(<its module>)`. So, in a module's code:
 * - no `.db` is read off a context or anything else (`ctx.db`, `ctx['db']`, `const { db } = ctx`) but to hand it straight to
 *   `installedModuleDb(…)` imported from `kernel/context.ts`, which scopes it to a module, or to read a module's declared
 *   tables (`module.db?.tables`, `module.db?.collectionTables`);
 * - no other part's `server/data.ts` is imported: another module's accessor would run the statements as that module;
 * - `moduleData(` is called only in the part's own `server/data.ts`, with its module's name written out, and only that
 *   file imports a value from `kernel/data/module-data.ts` (types such as `DataContext` may be imported anywhere);
 * - `scopedDb` (`kernel/data/scoped.ts`) is not imported: a module never picks another owner for a handle;
 * - nothing sends on a value of the part's `server/data.ts` (`db`, `own`, a namespace of it): no re-export from it, no
 *   export of a name bound to it or of an object holding one (`export const handle = { db }`), no exported function
 *   that returns one, a handle (`db(ctx)`) or someone else's callback wrapped as the module (`return own(callback)`),
 *   so no `export *` chain carries it to a front door; and a front door does not re-export any `db`: another part
 *   reaching it would run its statements as this module;
 * - `installedModuleDb` and `moduleCallback` (`kernel/context.ts`) are imported only by the files PLUGIN_SCOPERS (`map.ts`) lists,
 *   the ones that take a module's callback;
 * - neither `kernel/data/scoped.ts` nor (outside `server/data.ts`) `kernel/data/module-data.ts` nor (outside
 *   PLUGIN_SCOPERS) `kernel/context.ts` is loaded with a literal dynamic `import()`.
 * Not caught, left to review: `ctx[key]` with `key` a constant holding `'db'`, and a `db` read off a local that was
 * itself destructured from a context (`const { inner } = ctx; inner.db`). Row-level security refuses what such a
 * statement does to another owner's table (`kernel/upgrades/row-security.ts`).
 */

/** The kernel file that makes a module's accessor. */
export const MODULE_DATA = 'kernel/data/module-data.ts'
/** The kernel file that scopes a handle to an owner. */
export const SCOPED = 'kernel/data/scoped.ts'
/** The kernel file whose `installedModuleDb` and `moduleCallback` scope a handle to a module. */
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
  // The local names `installedModuleDb` from `kernel/context.ts` is bound to (`import { installedModuleDb as scope }`, or a namespace's
  // `.installedModuleDb`): only a handle handed straight to it is rescoped; a lookalike of the file's own is not, in any file.
  const moduleDbNames = new Set<string>()
  const contextNamespaces = new Set<string>()
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || resolveIn(files, file, statement.moduleSpecifier.text) !== CONTEXT) continue
    const bindings = statement.importClause?.isTypeOnly ? undefined : statement.importClause?.namedBindings
    if (bindings && ts.isNamespaceImport(bindings)) contextNamespaces.add(bindings.name.text)
    else if (bindings) for (const each of bindings.elements) if (!each.isTypeOnly && (each.propertyName ?? each.name).text === 'installedModuleDb') moduleDbNames.add(each.name.text)
  }
  const isModuleDb = (callee: ts.Expression): boolean => (ts.isIdentifier(callee) && moduleDbNames.has(callee.text))
    || (ts.isPropertyAccessExpression(callee) && callee.name.text === 'installedModuleDb' && ts.isIdentifier(callee.expression) && contextNamespaces.has(callee.expression.text))
  /** Whether `node` is the handle handed straight to `installedModuleDb(…)`: rescoped to the module, never used as it is. */
  const scopedToModule = (node: ts.Expression): boolean => ts.isCallExpression(node.parent) && node.parent.arguments[0] === node && isModuleDb(node.parent.expression)
  const isDataName = (expression: ts.Expression): boolean => (ts.isIdentifier(expression) && fromData.has(expression.text))
    || (ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression) && fromData.has(expression.expression.text))
  /**
   * Whether `expression` carries a value of the accessor file out: the name itself (`db`, `own`, `data.own`), an object
   * or array holding one (`{ db }`), or what calling it gives when that is not the module's own callback written out
   * there: `db(ctx)` is a handle, `own(callback)` runs someone else's code as the module; `own(async (db) => …)` is the
   * module's own.
   */
  const sendsData = (expression: ts.Expression | undefined, locals: ReadonlySet<string> = new Set()): boolean => {
    if (!expression) return false
    if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression)) return sendsData(expression.expression, locals)
    if (isDataName(expression) || (ts.isIdentifier(expression) && locals.has(expression.text))) return true
    if (ts.isObjectLiteralExpression(expression)) {
      return expression.properties.some(each => (ts.isShorthandPropertyAssignment(each) && (fromData.has(each.name.text) || locals.has(each.name.text)))
        || (ts.isPropertyAssignment(each) && sendsData(each.initializer, locals)) || (ts.isSpreadAssignment(each) && sendsData(each.expression, locals)))
    }
    if (ts.isArrayLiteralExpression(expression)) return expression.elements.some(each => sendsData(ts.isSpreadElement(each) ? each.expression : each, locals))
    if (ts.isCallExpression(expression) && isDataName(expression.expression)) {
      const [first] = expression.arguments
      return !first || !(ts.isArrowFunction(first) || ts.isFunctionExpression(first))
    }
    return false
  }
  /**
   * Whether a function sends a value of the accessor file out through what it returns, directly or through a local
   * name it bound to one first (`const handle = db(ctx); return handle`).
   */
  const returnsData = (fn: ts.SignatureDeclaration): boolean => {
    if (ts.isArrowFunction(fn) && !ts.isBlock(fn.body)) return sendsData(fn.body)
    const body = (fn as ts.FunctionLikeDeclarationBase).body
    if (!body) return false
    // The function's own names that hold one, in the order they are bound (a function inside answers for itself).
    const locals = new Set<string>()
    const bind = (node: ts.Node): void => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && sendsData(node.initializer, locals)) locals.add(node.name.text)
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left) && sendsData(node.right, locals)) locals.add(node.left.text)
      if (!ts.isFunctionLike(node)) ts.forEachChild(node, bind)
    }
    ts.forEachChild(body, bind)
    let found = false
    const look = (node: ts.Node): void => {
      if (found) return
      if (ts.isReturnStatement(node) && sendsData(node.expression, locals)) found = true
      else if (!ts.isFunctionLike(node)) ts.forEachChild(node, look)
    }
    ts.forEachChild(body, look)
    return found
  }
  const isFunction = (expression: ts.Expression | undefined): expression is ts.ArrowFunction | ts.FunctionExpression => !!expression
    && (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression))
  const exported = (node: ts.Node) => ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some(each => each.kind === ts.SyntaxKind.ExportKeyword)
  const visit = (node: ts.Node): void => {
    if (ts.isVariableStatement(node) && exported(node) && node.declarationList.declarations.some(each => sendsData(each.initializer)
      || (isFunction(each.initializer) && returnsData(each.initializer)))) crossed.push(lineOf(source, node))
    if (ts.isFunctionDeclaration(node) && exported(node) && returnsData(node)) crossed.push(lineOf(source, node))
    if (ts.isExportAssignment(node) && (sendsData(node.expression) || (isFunction(node.expression) && returnsData(node.expression)))) crossed.push(lineOf(source, node))
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [specifier] = node.arguments
      const target = specifier && ts.isStringLiteralLike(specifier) ? resolveIn(files, file, specifier.text) : undefined
      if (target === SCOPED || (target === MODULE_DATA && pathInPart(file) !== DATA_FILE) || (target === CONTEXT && !PLUGIN_SCOPERS.includes(file))) crossed.push(lineOf(source, node))
    }
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const target = resolveIn(files, file, node.moduleSpecifier.text)
      const values = valueNames(node)
      if (target && pathInPart(target) === DATA_FILE && partOf(target) !== KERNEL && partOf(target) !== part) crossed.push(lineOf(source, node))
      else if (target === MODULE_DATA && pathInPart(file) !== DATA_FILE && values.length > 0) crossed.push(lineOf(source, node))
      else if (target === SCOPED && (values.includes('scopedDb') || values.includes('*'))) crossed.push(lineOf(source, node))
      else if (target === CONTEXT && ['installedModuleDb', 'moduleCallback', '*'].some(name => values.includes(name)) && !PLUGIN_SCOPERS.includes(file)) crossed.push(lineOf(source, node))
      else if (ts.isExportDeclaration(node) && values.length > 0 && isData(target)) crossed.push(lineOf(source, node))
      else if (door && ts.isExportDeclaration(node) && values.includes('db')) crossed.push(lineOf(source, node))
    } else if (ts.isExportDeclaration(node) && !node.moduleSpecifier && node.exportClause && ts.isNamedExports(node.exportClause)
      && (node.exportClause.elements.some(each => !each.isTypeOnly && fromData.has((each.propertyName ?? each.name).text)) || (door && valueNames(node).includes('db')))) {
      crossed.push(lineOf(source, node))
    } else if (ts.isPropertyAccessExpression(node) && node.name.text === 'db' && !scopedToModule(node) && !declaredTables(node)) {
      handles.push(lineOf(source, node))
    } else if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) && node.argumentExpression.text === 'db') {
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

/** The fields of a module definition's `db` section: the tables it declares, which no handle has. */
const DECLARED_TABLES = new Set(['tables', 'collectionTables'])

/**
 * Whether `node` (a `.db`) is a module's definition's `db` section read for its tables (`module.db?.tables`,
 * `module.db.collectionTables`): what the module declares, never a handle.
 */
const declaredTables = (node: ts.PropertyAccessExpression): boolean => ts.isPropertyAccessExpression(node.parent)
  && node.parent.expression === node && DECLARED_TABLES.has(node.parent.name.text)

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
 * Every module file's use of a handle: `unscoped` lists the files that read `.db` (the test wants none),
 * `crossed` the `file:line` of each import of another part's accessor or `moduleData(` call outside the part's own one.
 */
export function moduleDataFindings(graph: Graph, read: (file: string) => string): { unscoped: string[], crossed: string[] } {
  if (!graph.files.includes(MODULE_LIST)) return { unscoped: [], crossed: [`${MODULE_LIST}: missing (core's modules are listed there with defineModule, kernel/module.ts)`] }
  // The part-to-module map is read from the module folders where there are any (RS9a), from the manifest elsewhere.
  const moduleOf = moduleOfParts(graph, read)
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

/**
 * Where `text` (the module file `file`, relative to `shade/`) names a parameter, a variable or a function after a value it
 * imports from its part's `server/data.ts` (`db`, `own`): inside that name's scope the accessor is out of reach, so
 * `db(ctx)` calls whatever the parameter holds and `db.select(…)` runs on the caller's handle, as the caller. One entry
 * per declaration, `file:line name`.
 */
export function accessorShadows(file: string, text: string, files: Set<string>): string[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const imported = new Set<string>()
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue
    const target = resolveIn(files, file, statement.moduleSpecifier.text)
    if (!target || pathInPart(target) !== DATA_FILE || partOf(target) === KERNEL) continue
    const clause = statement.importClause
    if (!clause || clause.isTypeOnly) continue
    if (clause.name) imported.add(clause.name.text)
    const bindings = clause.namedBindings
    if (bindings && ts.isNamespaceImport(bindings)) imported.add(bindings.name.text)
    else if (bindings) for (const each of bindings.elements) if (!each.isTypeOnly) imported.add(each.name.text)
  }
  if (!imported.size) return []
  const found: string[] = []
  const named = (name: ts.Node | undefined) => {
    if (name && ts.isIdentifier(name) && imported.has(name.text)) found.push(`${lineOf(source, name)} ${name.text}`)
  }
  const visit = (node: ts.Node): void => {
    if (ts.isParameter(node) || ts.isVariableDeclaration(node) || ts.isBindingElement(node)) named(node.name)
    else if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isClassDeclaration(node)) named(node.name)
    ts.forEachChild(node, visit)
  }
  for (const statement of source.statements) if (!ts.isImportDeclaration(statement)) visit(statement)
  return found
}

/** Every module file's declarations named after its accessor's values (`accessorShadows`). */
export function accessorShadowFindings(graph: Graph, read: (file: string) => string): string[] {
  const files = new Set(graph.files)
  return graph.files.filter(isModuleCode).flatMap(file => accessorShadows(file, read(file), files)).sort()
}

/** Why a module file never names anything after its accessor. */
export const NO_ACCESSOR_SHADOWS = 'A module file never names a parameter, a variable or a function after a value it imports from its part\'s `server/data.ts` (`db`, `own`): inside it the accessor is out of reach, so `db(ctx)` or `db.select(…)` runs on whatever the name holds, as the caller (decision 0019 point 8.1). Call it `handle` or `tx`, or take the context.'
