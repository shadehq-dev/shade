import ts from 'typescript'
import { parseModules, MODULE_LIST } from './features.ts'
import { partOf, pathInPart, resolveIn, type Graph } from './graph.ts'
import { ENTRY_POINTS, KERNEL } from './map.ts'

/*
 * A module reaches the database through its own handle (decision 0019 point 8.1): in a module's code (a part that is
 * neither the kernel nor an entry point; tests are left out), statements run through `db(ctx)` from the part's own
 * `server/data.ts`, which is `moduleData(<its module>)`. So, in a module's code:
 * - no `.db` is read off a context or anything else (`ctx.db`, `const { db } = ctx`): the files that still do are listed
 *   in UNSCOPED_FILES (scripts/architecture/map.ts), which only shrinks;
 * - no other part's `server/data.ts` is imported: another module's accessor would run the statements as that module;
 * - `moduleData(` is called only in the part's own `server/data.ts`, with its module's name written out.
 */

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
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const target = resolveIn(files, file, node.moduleSpecifier.text)
      if (target && pathInPart(target) === DATA_FILE && partOf(target) !== KERNEL && partOf(target) !== part) crossed.push(lineOf(source, node))
    } else if (ts.isPropertyAccessExpression(node) && node.name.text === 'db') {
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
