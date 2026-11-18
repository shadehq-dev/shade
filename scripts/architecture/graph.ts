import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, posix, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

/*
 * The import graph of SHADE's core (`shade/`), read with the TypeScript compiler's parser (no type checking): every
 * `import`, `export … from` and `import()` with a literal, in `.ts` files and in the scripts of `.vue` and `.astro`
 * files. Relative imports and `@shadestack/plugin-sdk/*` resolve to files; other packages are left out. Tests and
 * their helpers and fixtures (each package's `test/` folder) and generated or local folders are not part of the graph.
 */

export interface Import {
  /** Paths relative to `shade/`, with forward slashes. */
  from: string
  to: string
  /** Erased at build time (`import type`, or only type names): coupling, but never a runtime cycle. */
  typeOnly: boolean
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
  else if (specifier.startsWith('@shadestack/plugin-sdk/')) base = `plugin-sdk/${specifier.slice('@shadestack/plugin-sdk/'.length)}`
  else return null
  for (const candidate of [base, `${base}.ts`, `${base}/index.ts`]) if (files.has(candidate)) return candidate
  return null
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
  for (const file of files) {
    for (const { specifier, typeOnly } of importsIn(scriptOf(file, readFileSync(join(root, file), 'utf8')))) {
      const to = resolveIn(known, file, specifier)
      if (to && to !== file) imports.push({ from: file, to, typeOnly })
    }
  }
  return { files, imports }
}

/** The folders that hold one part per subfolder: `features/<name>/` and the business layer's `business/<name>/` (decision 0055). */
export const PART_FOLDERS: readonly string[] = ['features', 'business']

/** The part a file belongs to: `features/<name>/…` or `business/<name>/…` → name, otherwise its top folder (`kernel`, `blocks`, …). */
export function partOf(file: string): string {
  const segments = file.split('/')
  return PART_FOLDERS.includes(segments[0]!) ? segments[1]! : segments[0]!
}

/** The file's path inside its part: `features/entries/server/model.ts` → `server/model.ts`. */
export function pathInPart(file: string): string {
  const segments = file.split('/')
  return segments.slice(PART_FOLDERS.includes(segments[0]!) ? 2 : 1).join('/')
}

/** SHADE's core package folder. */
export const SHADE_ROOT = fileURLToPath(new URL('../../shade', import.meta.url))
