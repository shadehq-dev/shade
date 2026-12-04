// Relative imports name their file, extension included (`./context.ts`, never `./context`): Node runs the TypeScript
// source itself (type stripping) in development, for the console scripts, the thread entries and modules loaded from
// folders, and Node resolves no extensionless path. Two ways to check it:
// - `importExtensionsPlugin`, an ESLint rule for this repository (`shade/import-extensions`, eslint.config.mjs);
// - `node scripts/import-extensions.mjs <folder>…`, the same check for repositories without ESLint (the SHADE
//   workspace's modules and site, from the workspace's `pnpm test`), reading the .ts and .tsx files with TypeScript's parser.
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The extensions a relative import may end in: modules, and the files bundlers and Node load besides them. */
const EXTENSION = /\.(ts|tsx|mts|cts|js|mjs|cjs|json|vue|astro|svelte|css)$/

/** A relative specifier without its file's extension: `.`, `..`, `./x`, `../x/`, `./x/index`, `./x.sql` (for `x.sql.ts`). */
export function isExtensionless(specifier) {
  return /^\.\.?(\/|$)/.test(specifier) && !EXTENSION.test(specifier)
}

const MESSAGE = 'Name the file of a relative import, extension included (`./x.ts`, `./x/index.ts`): Node resolves no extensionless path.'

/** The ESLint plugin: `shade/import-extensions`. */
export const importExtensionsPlugin = {
  rules: {
    'import-extensions': {
      meta: {
        type: 'problem',
        docs: { description: MESSAGE },
        messages: { extensionless: `${MESSAGE} ("{{specifier}}")` },
        schema: []
      },
      create(context) {
        const check = (source) => {
          if (source?.type === 'Literal' && typeof source.value === 'string' && isExtensionless(source.value)) {
            context.report({ node: source, messageId: 'extensionless', data: { specifier: source.value } })
          }
        }
        return {
          ImportDeclaration: node => check(node.source),
          ExportAllDeclaration: node => check(node.source),
          ExportNamedDeclaration: node => check(node.source),
          ImportExpression: node => check(node.source),
          TSImportType: node => check(node.argument?.type === 'TSLiteralType' ? node.argument.literal : node.argument)
        }
      }
    }
  }
}

const SKIP = new Set(['node_modules', '.git', '.nuxt', '.output', 'dist', '.astro', '.svelte-kit', '.next', 'coverage', 'playwright-report', 'test-results'])

function* typeScriptFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP.has(entry.name)) yield* typeScriptFiles(join(dir, entry.name))
    } else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      yield join(dir, entry.name)
    }
  }
}

/** Every extensionless relative specifier in the .ts and .tsx files under `folders`, as `file:line specifier`. */
export function findExtensionless(folders) {
  const ts = createRequire(fileURLToPath(new URL('../package.json', import.meta.url)))('typescript')
  const found = []
  for (const folder of folders) {
    for (const file of typeScriptFiles(resolve(folder))) {
      const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
      const visit = (node) => {
        let literal
        if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) literal = node.moduleSpecifier
        else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) literal = node.arguments[0]
        else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) literal = node.argument.literal
        if (literal && isExtensionless(literal.text)) {
          const line = source.getLineAndCharacterOfPosition(literal.getStart(source)).line + 1
          found.push(`${relative(process.cwd(), file)}:${line} ${literal.text}`)
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
    }
  }
  return found
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const folders = process.argv.slice(2)
  if (!folders.length) {
    console.error('Usage: node scripts/import-extensions.mjs <folder>…')
    process.exit(2)
  }
  const found = findExtensionless(folders)
  for (const line of found) console.error(line)
  if (found.length) {
    console.error(`\n${found.length} relative import(s) without a file extension. ${MESSAGE}`)
    process.exit(1)
  }
  console.info(`Relative imports name their files (${folders.join(', ')}).`)
}
