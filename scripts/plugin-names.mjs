// Core never knows a plugin (decision 0044, point 9): outside a plugin's own repository, its name may appear in
// comments only. Two halves, both run by `pnpm lint`:
// - `pluginNamesPlugin`, an ESLint rule for code (strings, template strings, names), used by eslint.config.mjs and
//   apps/admin/eslint.config.mjs;
// - `node scripts/plugin-names.mjs`, the same check for every other file core has (texts, SQL, CSS, Vue and Astro
//   templates, configuration), with their comments left out.
// The names are the official plugins' (and every plugin in the workspace's plugins/ folder next to this repository).
// Only this file names them; it is the rule, not a use.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { extname, join, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

/** The plugins core must never name: the official ones, and those beside it in the SHADE workspace. */
export function pluginNames() {
  const names = new Set(['analytics', 'appointments', 'commerce', 'website'])
  const workspace = join(root, '..', 'plugins')
  if (existsSync(workspace)) for (const entry of readdirSync(workspace, { withFileTypes: true })) if (entry.isDirectory()) names.add(entry.name)
  return [...names]
}

/**
 * Names that are everyday words as well (decision 0059: `website`): flagged only as a plugin names itself in code and
 * texts, in its namespaces (`website-pages`, `website_redirects`, `website.theme.read`) and its folder
 * (`plugins/website`), never as the word (Open Graph's `og:type`, "the website" in a sentence).
 */
export const EVERYDAY_WORDS = new Set(['website'])

const escaped = name => name.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')
const pattern = () => new RegExp(pluginNames().map(name => EVERYDAY_WORDS.has(name)
  ? `${escaped(name)}(?=[-_.][a-z0-9])|plugins/${escaped(name)}\\b`
  : escaped(name)).join('|'), 'i')

/** The ESLint plugin: `shade/no-plugin-names`. */
export const pluginNamesPlugin = {
  rules: {
    'no-plugin-names': {
      meta: {
        type: 'problem',
        docs: { description: 'Core never names a plugin; only comments may (decision 0044, point 9).' },
        messages: { named: 'Core never names a plugin ("{{name}}"); only comments may (decision 0044, point 9).' },
        schema: []
      },
      create(context) {
        const names = pattern()
        const check = (node, text) => {
          const found = names.exec(text)
          if (found) context.report({ node, messageId: 'named', data: { name: found[0] } })
        }
        return {
          Literal: node => typeof node.value === 'string' && check(node, node.value),
          TemplateElement: node => check(node, node.value.raw),
          Identifier: node => check(node, node.name),
          JSXText: node => check(node, node.value)
        }
      }
    }
  }
}

/**
 * Folders and files the check leaves out: dependencies, builds, test output, the decision records, core's migration
 * history (a record too: it created and dropped what plugins took over), this file.
 */
const SKIPPED = /(^|\/)(node_modules|dist|\.output|\.nuxt|\.astro|\.data|\.git|\.claude|\.shade|test-results|playwright-report|docs|\.auth|migrations)(\/|$)/
const SKIPPED_FILES = new Set(['scripts/plugin-names.mjs', 'pnpm-lock.yaml'])
/** Code ESLint already checks (with `shade/no-plugin-names`); everything else textual is checked here. */
const LINTED = new Set(['.ts', '.mjs', '.js', '.cjs', '.tsx'])
const TEXT = new Set(['.json', '.sql', '.css', '.vue', '.astro', '.yaml', '.yml', '.html', '.txt', '.example', ''])

/** The file's text without its comments, by kind. */
function withoutComments(text, extension) {
  let out = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '')
  if (extension === '.sql') out = out.replace(/--.*$/gm, '')
  if (['.yaml', '.yml', '.example', ''].includes(extension)) out = out.replace(/(^|\s)#.*$/gm, '$1')
  if (['.vue', '.astro'].includes(extension)) out = out.replace(/(^|[^:"'`])\/\/.*$/gm, '$1')
  return out
}

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    const rel = relative(root, path).split(sep).join('/')
    if (SKIPPED.test(rel) || SKIPPED_FILES.has(rel)) return []
    if (entry.isDirectory()) return files(path)
    const extension = extname(entry.name)
    if (LINTED.has(extension) || extension === '.md') return []
    // Files without an extension: Dockerfiles, Caddyfiles and the like.
    if (!TEXT.has(extension) && !/^(Dockerfile|Caddyfile)/.test(entry.name)) return []
    return [rel]
  })
}

/** Every place outside comments where a non-JS file names a plugin: `path:line: name`. */
export function namedInFiles() {
  const names = pattern()
  const found = []
  for (const rel of files(root)) {
    const text = withoutComments(readFileSync(join(root, rel), 'utf8'), extname(rel))
    text.split(/\r?\n/).forEach((line, index) => {
      const match = names.exec(line)
      if (match) found.push(`${rel}:${index + 1}: ${match[0]}`)
    })
  }
  return found
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const found = namedInFiles()
  if (found.length) {
    console.error(`Core never names a plugin; only comments may (decision 0044, point 9):\n${found.map(line => `  ${line}`).join('\n')}`)
    process.exit(1)
  }
}
