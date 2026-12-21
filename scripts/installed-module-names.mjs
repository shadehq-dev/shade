// Core never knows a module (decision 0011): outside a module's own repository, its name may appear in
// comments only. Two halves, both run by `pnpm lint`:
// - `installedModuleNamesPlugin`, an ESLint rule for code (strings, template strings, names), used by eslint.config.mjs and
//   apps/dash/eslint.config.mjs;
// - `node scripts/installed-module-names.mjs`, the same check for every other file core has (texts, SQL, CSS, Vue and Astro
//   templates, configuration), with their comments left out.
// The names are the official modules' (and every module in the workspace's modules/ folder next to this repository).
// Only this file names them; it is the rule, not a use.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

/** The modules core must never name: the official ones, and those beside it in the SHADE workspace. */
export function installedModuleNames() {
  const names = new Set(['analytics', 'appointments', 'commerce', 'import', 'nl', 'website'])
  const workspace = join(root, '..', 'modules')
  if (existsSync(workspace)) for (const entry of readdirSync(workspace, { withFileTypes: true })) if (entry.isDirectory()) names.add(entry.name)
  return [...names]
}

/**
 * Names that are everyday words as well (decision 0012: `website`; `forms`, the forms module, decision 0002 point 3;
 * `payments`, batch E2; `editorial`, batch E4, which the Apache licence uses as a word): flagged only as a module names itself in code and texts, in its namespaces (`website-pages`,
 * `website_redirects`, `website.theme.read`) and its folder (`modules/website`), never as the word (Open Graph's
 * `og:type`, "the website" in a sentence, `document.forms`, Mollie's `/v2/payments`).
 */
export const EVERYDAY_WORDS = new Set(['website', 'forms', 'payments', 'editorial'])

/**
 * Names so common in code that even their namespaces are core's own words (batch E5: `import`, a keyword of the
 * language, and core's `import-rows.ts`, `instance.import` and import scripts): flagged only in the module's paths, its
 * folder (`modules/import`), its API (`/api/packages/import`) and its admin pages (`/modules/import/…`); and `nl`
 * (batch NL1, the Dutch services module), which is also the Dutch language code core writes everywhere (`nl`, `nl-NL`,
 * `nl.json`, "only" and "online" contain it). Some modules in the workspace are words of core's too: `discord`, one of
 * core's own channel kinds by the service's name (decision 0013: `discordBody`, "a Slack or Discord address");
 * `project`, a word of Docker Compose (`COMPOSE_PROJECT_NAME`, its `project` labels) and of CDNs (a project id); and
 * `example`, the complete example's folder, a word core writes wherever it shows one (`example.org`).
 */
export const PATH_ONLY_WORDS = new Set(['import', 'nl', 'discord', 'project', 'example'])

const escaped = name => name.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')
const pattern = () => new RegExp(installedModuleNames().map(name => PATH_ONLY_WORDS.has(name)
  ? `(?:modules|packages)/${escaped(name)}\\b`
  : EVERYDAY_WORDS.has(name)
    ? `${escaped(name)}(?=[-_.][a-z0-9])|(?:modules|packages)/${escaped(name)}\\b`
    : escaped(name)).join('|'), 'i')

/** The ESLint plugin: `shade/no-installed-module-names`. */
export const installedModuleNamesPlugin = {
  rules: {
    'no-installed-module-names': {
      meta: {
        type: 'problem',
        docs: { description: 'Core never names a plugin; only comments may (decision 0011).' },
        messages: { named: 'Core never names a plugin ("{{name}}"); only comments may (decision 0011).' },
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
 * history (a record too: it created and dropped what modules took over), this file, and CI workflows: a workflow must
 * name the modules it clones or excludes (release.yml excludes the private ones), which decision 0011's rule for
 * core's code and texts was not meant to forbid.
 */
const SKIPPED = /(^|\/)(node_modules|dist|\.output|\.nuxt|\.astro|\.data|\.git|\.claude|\.shade|test-results|playwright-report|docs|\.auth|migrations|\.github)(\/|$)/
// The renumbering's map (decisions-renumber.mjs) says which records went to which module's repository.
const SKIPPED_FILES = new Set(['scripts/installed-module-names.mjs', 'scripts/decisions-map.json', 'pnpm-lock.yaml'])
/** Code ESLint already checks (with `shade/no-installed-module-names`); everything else textual is checked here. */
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

/** Whether core checks a file by this path (relative, with `/`): not skipped, and textual but not code ESLint checks. */
export function checked(rel) {
  if (SKIPPED.test(rel) || SKIPPED_FILES.has(rel)) return false
  const name = basename(rel)
  const extension = extname(name)
  if (LINTED.has(extension) || extension === '.md') return false
  // Files without an extension: Dockerfiles, Caddyfiles and the like.
  return TEXT.has(extension) || /^(Dockerfile|Caddyfile)/.test(name)
}

/**
 * Core's files as git sees them: tracked, and new ones not yet added, never what git ignores. Files the dev server
 * writes (the admin's `dev-modules.css`, which names the workspace's modules on purpose) are ignored, so the check
 * passes while `pnpm dev` runs. A file deleted but not yet committed is left out.
 */
export function files(dir = root) {
  const listed = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return [...new Set(listed.split('\0').filter(Boolean))].filter(rel => checked(rel) && existsSync(join(dir, rel))).sort()
}

/** Every place outside comments where a non-JS file names a module: `path:line: name`. */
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
    console.error(`Core never names a plugin; only comments may (decision 0011):\n${found.map(line => `  ${line}`).join('\n')}`)
    process.exit(1)
  }
}
