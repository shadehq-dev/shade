import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { apiSources } from './contexts.ts'
import { fileReader, SHADE_ROOT, type Graph } from './graph.ts'

/*
 * Statements run through the scoped database handle (decision 0019 point 8.1): the kernel opens the pool, scopes each
 * context's handle to its owner and tenant and sets them on the connection. Outside `kernel/`, in code that is not a test:
 * - the raw pool is reached only by the files RAW_CLIENT_USERS lists (scripts/architecture/map.ts): a value import of
 *   `postgres`, `drizzle-orm/postgres-js`, `kernel/db/client.ts` or `createDb` from `@shadestack/core/db`, or `.$client`;
 * - nothing names the connection's scope or role in a string or template: `set_config(` or `current_setting(` with a
 *   `shade.` setting (or a name not written out), `set role`, `reset role`;
 * - `sql.raw` takes a literal only.
 */

/** The kernel's folder, relative to `shade/`: it builds the handle, and the rule does not look inside it. */
export const KERNEL_FOLDER = 'kernel/'

const DRIVERS = new Set(['postgres', 'drizzle-orm/postgres-js'])
const CLIENT_FILE = /(^|\/)kernel\/db\/client(\.ts)?$/
const SCOPE_SETTING = /\b(set_config|current_setting)\s*\(\s*(?!'(?!shade\.))/i
const ROLE = /\b(re)?set\s+(local\s+|session\s+)?role\b/i

const lineOf = (source: ts.SourceFile, node: ts.Node) => `${source.fileName}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`

const reachesPool = (specifier: string, names: readonly string[]): boolean =>
  DRIVERS.has(specifier) || CLIENT_FILE.test(specifier) || (specifier === '@shadestack/core/db' && names.includes('createDb'))

/** The pieces of literal text in a string or template node, or none. */
function literalTexts(node: ts.Node): string[] {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return [node.text]
  if (ts.isTemplateExpression(node)) return [node.head.text, ...node.templateSpans.map(span => span.literal.text)]
  return []
}

/** What `text` does with the database outside the scoped handle: `raw` reaches the pool, `forbidden` is refused everywhere. */
export function unscopedUses(file: string, text: string): { raw: string[], forbidden: string[] } {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const raw: string[] = []
  const forbidden: string[] = []
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const typeOnly = ts.isImportDeclaration(node) ? node.importClause?.isTypeOnly === true : node.isTypeOnly
      const bindings = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause
      const names = bindings && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings))
        ? bindings.elements.filter(element => !element.isTypeOnly).map(element => (element.propertyName ?? element.name).text)
        : []
      const whole = ts.isImportDeclaration(node) ? !!node.importClause?.name || (!!bindings && ts.isNamespaceImport(bindings)) || !node.importClause : !bindings
      if (!typeOnly && (whole || names.length > 0) && reachesPool(node.moduleSpecifier.text, whole ? ['createDb'] : names)) raw.push(lineOf(source, node))
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [specifier] = node.arguments
      if (specifier && ts.isStringLiteral(specifier) && reachesPool(specifier.text, ['createDb'])) raw.push(lineOf(source, node))
    } else if (ts.isPropertyAccessExpression(node) && node.name.text === '$client') {
      raw.push(lineOf(source, node))
    } else if (ts.isElementAccessExpression(node) && literalTexts(node.argumentExpression).includes('$client')) {
      raw.push(lineOf(source, node))
    } else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'raw' && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'sql') {
      const [argument] = node.arguments
      if (node.arguments.length !== 1 || !argument || !(ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument))) forbidden.push(lineOf(source, node))
    }
    if (literalTexts(node).some(piece => SCOPE_SETTING.test(piece) || ROLE.test(piece))) forbidden.push(lineOf(source, node))
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { raw, forbidden }
}

/**
 * Every use outside the scoped handle in core (`shade/`, outside `kernel/`) and in the API: `raw` lists the files that
 * reach the pool (held against RAW_CLIENT_USERS), `forbidden` the `file:line` of each refused statement.
 */
export function scopedFindings(graph: Graph): { raw: string[], forbidden: string[] } {
  const core = fileReader(SHADE_ROOT)
  const base = join(SHADE_ROOT, '..')
  const raw = new Set<string>()
  const forbidden: string[] = []
  const add = (file: string, text: string) => {
    const found = unscopedUses(file, text)
    if (found.raw.length > 0) raw.add(file)
    forbidden.push(...found.forbidden)
  }
  for (const file of graph.files) {
    if (!file.startsWith(KERNEL_FOLDER) && file.endsWith('.ts')) add(`shade/${file}`, core(file))
  }
  for (const file of apiSources()) add(file, readFileSync(join(base, file), 'utf8'))
  return { raw: [...raw].sort(), forbidden: forbidden.sort() }
}

/** Why a statement may not run outside the scoped handle. */
export const NO_UNSCOPED_STATEMENTS = 'Statements run through the context\'s scoped database handle (decision 0019 point 8.1): `ctx.db`, or `moduleData(name).db(ctx)`; never the driver, `createDb` or `.$client` outside the files RAW_CLIENT_USERS lists (scripts/architecture/map.ts), never `set_config`/`current_setting` of a `shade.` setting, `set role` or `reset role` written in a string, and `sql.raw` with a literal only.'
