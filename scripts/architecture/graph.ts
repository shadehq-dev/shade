import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, posix, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

/*
 * The import graph of SHADE's core (`shade/`), read with the TypeScript compiler's parser (no type checking): every
 * `import`, `export … from`, `import()` with a literal and `declare module '…'` (a type-only edge), in `.ts` files and in the scripts of `.vue` and `.astro`
 * files. Relative imports and `@shadestack/module-sdk/*` resolve to files; other packages are left out. The admin
 * auto-imports parts' composables, utils and components (`apps/admin/modules/shade-modules.ts`): a use of one of
 * those names in an admin file is an edge too (`auto`), though no import statement says so. Tests and
 * their helpers and fixtures (each package's `test/` folder) and generated or local folders are not part of the graph.
 */

export interface Import {
  /** Paths relative to `shade/`, with forward slashes. */
  from: string
  to: string
  /** Erased at build time (`import type`, or only type names): coupling, but never a runtime cycle. */
  typeOnly: boolean
  /** A name the admin auto-imports (`autoImportsOf`), used without an import statement: the admin's way into a part. */
  auto?: true
}

export interface Graph {
  files: string[]
  imports: Import[]
}

const SKIPPED_FOLDERS = new Set(['node_modules', '.data', '.astro', 'dist', 'test'])
const SOURCE = /\.(ts|vue|astro)$/
const SKIPPED_FILES = /\.(test|spec)\.ts$|\.d\.ts$/

function walk(dir: string, root: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      if (!SKIPPED_FOLDERS.has(name)) walk(path, root, out)
    } else if (SOURCE.test(name) && !SKIPPED_FILES.test(name)) {
      const rel = relative(root, path).split(sep).join('/')
      // Configuration at the package root (drizzle.config.ts) is no part.
      if (rel.includes('/')) out.push(rel)
    }
  }
}

/** The TypeScript a file holds: itself, a Vue file's `<script>` blocks, an Astro file's frontmatter and scripts. */
export function scriptOf(file: string, text: string): string {
  if (file.endsWith('.ts')) return text
  const parts: string[] = []
  if (file.endsWith('.astro')) {
    const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
    if (front) parts.push(front[1]!)
  }
  for (const match of text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)) parts.push(match[1]!)
  return parts.join('\n')
}

/** `{ specifier, typeOnly }` for every import in the source. */
export function importsIn(source: string): { specifier: string, typeOnly: boolean }[] {
  const sf = ts.createSourceFile('x.ts', source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS)
  const found: { specifier: string, typeOnly: boolean }[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause
      const named = clause?.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements : null
      const typeOnly = !!clause && (clause.isTypeOnly || (!clause.name && !!named && named.length > 0 && named.every(element => element.isTypeOnly)))
      found.push({ specifier: node.moduleSpecifier.text, typeOnly })
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const named = node.exportClause && ts.isNamedExports(node.exportClause) ? node.exportClause.elements : null
      found.push({ specifier: node.moduleSpecifier.text, typeOnly: node.isTypeOnly || (!!named && named.length > 0 && named.every(element => element.isTypeOnly)) })
    } else if (ts.isModuleDeclaration(node) && ts.isStringLiteral(node.name)) {
      // `declare module './x' { … }` widens another module's types (an interface it declares): coupling at type level.
      found.push({ specifier: node.name.text, typeOnly: true })
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
      found.push({ specifier: node.arguments[0].text, typeOnly: false })
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

/** A specifier as a file in `files`, or null when it points outside the graph (another package, a missing file). */
export function resolveIn(files: Set<string>, from: string, specifier: string): string | null {
  let base: string
  if (specifier.startsWith('.')) base = posix.normalize(posix.join(posix.dirname(from), specifier))
  else if (specifier.startsWith('@shadestack/module-sdk/')) base = `module-sdk/${specifier.slice('@shadestack/module-sdk/'.length)}`
  else return null
  for (const candidate of [base, `${base}.ts`, `${base}/index.ts`]) if (files.has(candidate)) return candidate
  return null
}

/*
 * The admin's auto-imports, as `apps/admin/modules/shade-modules.ts` mounts them: the exports of the files directly in
 * a part's `admin/composables/` and `admin/utils/` (a default export by its file name, camelCased), the components in
 * its `admin/components/` and in field types' `fields/<kind>/admin/` by file name (PascalCase, no folder prefix).
 */
const AUTO_SCRIPT = /^(?:(?:features|business)\/[^/]+|modules\/[^/]+\/[^/]+)\/admin\/(?:composables|utils)\/[^/]+\.ts$/
const AUTO_COMPONENT = /^(?:(?:(?:features|business)\/[^/]+|modules\/[^/]+\/[^/]+)\/admin\/components|fields\/[^/]+\/admin)\/(?:.+\/)?([^/]+)\.vue$/
/** The files that can use the auto-imports: the admin parts of features, business parts, module parts and field types. */
const ADMIN_FILE = /^(?:(?:features|business|fields)\/[^/]+|modules\/[^/]+\/[^/]+)\/admin\//

export interface AutoImport {
  file: string
  /** Only a type (`export type`, `export interface`). */
  typeOnly: boolean
}

export interface AutoImports {
  /** Composables' and utils' names. */
  names: Map<string, AutoImport[]>
  /** Components' names, PascalCase. */
  components: Map<string, AutoImport[]>
}

const camel = (name: string) => name.replace(/[-_.]+([a-z0-9])/gi, (_, letter: string) => letter.toUpperCase())
const pascal = (name: string) => {
  const value = camel(name)
  return value.charAt(0).toUpperCase() + value.slice(1)
}
const modifier = (node: ts.Node, kind: ts.SyntaxKind) => ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some(each => each.kind === kind)

/** The names a composable's or util's file exports, each with whether it is only a type. */
export function exportedNames(fileName: string, source: string): { name: string, typeOnly: boolean }[] {
  const sf = ts.createSourceFile('x.ts', source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS)
  const found: { name: string, typeOnly: boolean }[] = []
  const byFile = camel(fileName.replace(/\.ts$/, ''))
  for (const node of sf.statements) {
    if (ts.isExportAssignment(node) && !node.isExportEquals) found.push({ name: byFile, typeOnly: false })
    else if (ts.isExportDeclaration(node) && node.exportClause && ts.isNamedExports(node.exportClause)) {
      for (const element of node.exportClause.elements) found.push({ name: element.name.text, typeOnly: node.isTypeOnly || element.isTypeOnly })
    } else if (!modifier(node, ts.SyntaxKind.ExportKeyword)) continue
    else if (modifier(node, ts.SyntaxKind.DefaultKeyword)) found.push({ name: byFile, typeOnly: false })
    else if (ts.isVariableStatement(node)) {
      for (const declaration of node.declarationList.declarations) if (ts.isIdentifier(declaration.name)) found.push({ name: declaration.name.text, typeOnly: false })
    } else if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isEnumDeclaration(node)) && node.name) found.push({ name: node.name.text, typeOnly: false })
    else if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) found.push({ name: node.name.text, typeOnly: true })
  }
  return found
}

/** Every name the admin auto-imports from `files`, with the file that gives it. `read` returns a file's TypeScript. */
export function autoImportsOf(files: readonly string[], read: (file: string) => string): AutoImports {
  const names = new Map<string, AutoImport[]>(), components = new Map<string, AutoImport[]>()
  const add = (map: Map<string, AutoImport[]>, name: string, entry: AutoImport) => (map.get(name) ?? map.set(name, []).get(name)!).push(entry)
  for (const file of files) {
    if (AUTO_SCRIPT.test(file)) for (const { name, typeOnly } of exportedNames(posix.basename(file), read(file))) add(names, name, { file, typeOnly })
    const component = AUTO_COMPONENT.exec(file)
    if (component) add(components, pascal(component[1]!), { file, typeOnly: false })
  }
  return { names, components }
}

/** Names more than one file gives (`name: file, file`): the admin auto-imports only one of them. */
export function autoImportClashes(auto: AutoImports): string[] {
  return [...auto.names, ...auto.components]
    .filter(([, given]) => given.length > 1)
    .map(([name, given]) => `${name}: ${given.map(entry => entry.file).join(', ')}`)
    .sort()
}

/** The names a script binds itself (imports, declarations, parameters): an auto-import of the same name is not used. */
function boundNames(sf: ts.SourceFile): Set<string> {
  const bound = new Set<string>()
  const bind = (name: ts.BindingName) => {
    if (ts.isIdentifier(name)) bound.add(name.text)
    else for (const element of name.elements) if (!ts.isOmittedExpression(element)) bind(element.name)
  }
  const visit = (node: ts.Node): void => {
    if (ts.isImportClause(node) && node.name) bound.add(node.name.text)
    else if (ts.isImportSpecifier(node) || ts.isNamespaceImport(node)) bound.add(node.name.text)
    else if (ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node)) bind(node.name)
    else if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node)) && node.name) bound.add(node.name.text)
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return bound
}

/** The identifiers a script uses (a property's or a member's name is none). */
function usedNames(sf: ts.SourceFile): Set<string> {
  const used = new Set<string>()
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) {
      const parent = node.parent
      const isMemberName = (ts.isPropertyAccessExpression(parent) && parent.name === node)
        || (ts.isQualifiedName(parent) && parent.right === node)
        || ((ts.isPropertyAssignment(parent) || ts.isPropertySignature(parent) || ts.isPropertyDeclaration(parent) || ts.isMethodDeclaration(parent) || ts.isMethodSignature(parent)) && parent.name === node)
      if (!isMemberName) used.add(node.text)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return used
}

/** A Vue file's template: the file without its `<script>` and `<style>` blocks. */
const templateOf = (text: string) => text.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/g, '')

/**
 * What an admin file (`text`, as on disk) uses of the auto-imports: the names its script uses and doesn't bind, and in a
 * Vue file's template the names in `{{ … }}` and bound attributes (`:x`, `@x`, `v-…`, `#slot`) and the components its
 * tags name (`<EntryPresence>`, `<entry-presence>`, `<LazyEntryPresence>`).
 */
export function autoImportsUsed(file: string, text: string, auto: AutoImports): AutoImport[] {
  const sf = ts.createSourceFile('x.ts', scriptOf(file, text), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const bound = boundNames(sf)
  const names = usedNames(sf)
  const used: AutoImport[] = []
  if (file.endsWith('.vue')) {
    const template = templateOf(text)
    for (const match of template.matchAll(/\s(?::|@|v-|#)[\w:.\-[\]]*\s*=\s*"([^"]*)"|\{\{([\s\S]*?)\}\}/g)) {
      for (const name of (match[1] ?? match[2] ?? '').matchAll(/(?<![.\w$])[A-Za-z_$][\w$]*/g)) names.add(name[0])
    }
    for (const tag of template.matchAll(/<([A-Za-z][\w-]*)/g)) used.push(...auto.components.get(pascal(tag[1]!).replace(/^Lazy(?=[A-Z])/, '')) ?? [])
  }
  for (const name of names) if (!bound.has(name)) used.push(...auto.names.get(name) ?? [])
  return used
}

/** Reads a file of the folder `root` (paths as in the graph), for the checks that look inside files. */
export const fileReader = (root: string) => (file: string): string => scriptOf(file, readFileSync(join(root, file), 'utf8'))

/** Reads the graph of the folder `root` (SHADE's `shade/`). */
export function readGraph(root: string): Graph {
  if (!existsSync(root)) throw new Error(`No such folder: ${root}`)
  const files: string[] = []
  walk(root, root, files)
  files.sort()
  const known = new Set(files)
  const imports: Import[] = []
  const texts = new Map(files.map(file => [file, readFileSync(join(root, file), 'utf8')]))
  for (const file of files) {
    for (const { specifier, typeOnly } of importsIn(scriptOf(file, texts.get(file)!))) {
      const to = resolveIn(known, file, specifier)
      if (to && to !== file) imports.push({ from: file, to, typeOnly })
    }
  }
  const auto = autoImportsOf(files, file => scriptOf(file, texts.get(file)!))
  for (const file of files) {
    if (!ADMIN_FILE.test(file)) continue
    // One edge per file it reaches, type-only when every name it uses there is a type.
    const reached = new Map<string, boolean>()
    for (const { file: to, typeOnly } of autoImportsUsed(file, texts.get(file)!, auto)) if (to !== file) reached.set(to, (reached.get(to) ?? true) && typeOnly)
    for (const [to, typeOnly] of reached) imports.push({ from: file, to, typeOnly, auto: true })
  }
  return { files, imports }
}

/**
 * The folders that hold one part per subfolder: `features/<name>/`, the business layer's `business/<name>/`
 * (decision 0002) and, since RS9a, a ported module's `modules/<module>/<name>/` (decision 0019 point 2: the
 * module's folder holds its parts as subfolders).
 */
export const PART_FOLDERS: readonly string[] = ['features', 'business', 'modules']

/** Whether the file is in a module's folder: `modules/<module>/<part>/…` (RS9a). */
export const inModuleFolder = (file: string): boolean => file.startsWith('modules/')

/** The module a file in `modules/` belongs to: `modules/operations/queue/server/x.ts` → `operations`. */
export function moduleOfFile(file: string): string {
  return file.split('/')[1]!
}

/** The part a file belongs to: `modules/<module>/<name>/…` → name, `features/<name>/…` or `business/<name>/…` → name, otherwise its top folder (`kernel`, `blocks`, …). */
export function partOf(file: string): string {
  const segments = file.split('/')
  if (inModuleFolder(file)) return segments[2]!
  return PART_FOLDERS.includes(segments[0]!) ? segments[1]! : segments[0]!
}

/** The file's path inside its part: `features/entries/server/model.ts` → `server/model.ts`; `modules/operations/queue/server/x.ts` → `server/x.ts`. */
export function pathInPart(file: string): string {
  const segments = file.split('/')
  if (inModuleFolder(file)) return segments.slice(3).join('/')
  return segments.slice(PART_FOLDERS.includes(segments[0]!) ? 2 : 1).join('/')
}

/** SHADE's core package folder. */
export const SHADE_ROOT = fileURLToPath(new URL('../../shade', import.meta.url))
