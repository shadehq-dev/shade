// Publishes core, the module SDK and svg to npm, public, under @shadestack (decision 0005):
//
//   pnpm release:packages [--dry-run]                       → packs every package and checks it, publishes nothing
//   pnpm release:packages --publish [--registry <https URL>] → the same, then publishes them (the release runner only)
//   pnpm release:packages --bump …                          → first moves every published package to SHADE's version
//                                                              in one commit (the release train, decision 0012 point 7)
//
// One version line (decision 0012 point 7): core (`shade/`), the module SDK (`shade/module-sdk`) and `packages/svg`
// carry SHADE's version (`SHADE_VERSION`) and are published together — one release train. `--bump` moves every
// published package to SHADE's version in one commit when they have drifted, and `pnpm release:gates` fails while
// they differ or a changelog section is missing. Everything publishes under the `next` tag until a stable 0.1.0
// exists (a `v0.1.0` tag); `latest` only from then (`distTag`). The frontend kit, with the framework adapters'
// own version lines, is released from shadehq-dev/shade-frontend by its own copy of this script (decision 0016
// point 12.8).
//
// Nothing is published without --publish. The registry is npm's public one unless --registry names another (https
// only); its token comes from the npm configuration the release runner has (`//registry.npmjs.org/:_authToken=…` in
// its .npmrc), never from this repository. To npm's registry, --publish runs only on GitHub Actions with npm provenance
// (`publishProblems`): nothing is published by hand.
// The packages to publish are those whose package.json has `publishConfig`, with `access: public`; they stay `private`
// in the workspace, so a stray `pnpm publish` refuses them and only this script, which sets the registry, publishes.
//
// Each package is staged first, as its folder, with exactly the files its entry points reach (followed through their
// imports), so nothing of the repository that it does not use goes out, and nothing it uses is left behind:
// - a file it imports from another published package (the module SDK, which is made of core's files, importing them)
//   is imported through that package, never copied: the relative import becomes `<package>/<subpath>`, by that
//   package's `exports`, else `<package>/internal/<path>` (`INTERNAL_EXPORT`, which that package then has as published,
//   with the files it gives so), and the package is a dependency at SHADE's exact version (decision 0005);
// - a file of no published package (a repository script the SDK's test database uses) is copied in, at its path in
//   the repository, and the imports between the files are rewritten to their places;
// - its dependencies are what its files import, at the versions their own package.json gives (`workspace:` → that
//   package's version);
// - then it is packed with pnpm, and the tarball is checked: the version is SHADE's, no
//   `workspace:` is left, every relative import resolves inside the package and every other import is a dependency, a
//   peer, Node's own or the framework's (`astro:`, `$app/`, `#imports`); it holds no file of another published package, and every file it
//   imports from one is given by that package as published, which it depends on at SHADE's exact version;
// - and it carries SHADE's licence (decision 0005): the repository's LICENSE (Apache-2.0) and NOTICE, with
//   `license: Apache-2.0`;
// - and it publishes no secret: no `.env`, `.npmrc` or key file, and no text shaped like a private key or a token
//   (`packedSecretProblems`).
// Each package goes out built (decision 0005): its TypeScript compiled where it is staged to JavaScript and declaration
// files (`buildStaged`), its exports pointing at them (`builtExports`), no TypeScript source left, since Node runs none
// from node_modules. Last, the packages as packed are unpacked into a scratch project and every entry imported, and every
// bin run, on plain Node (`nodeLoadProblems`): what a module or a site gets from npm.
//
// Before any of that, the contracts (`releaseContractProblems`; SHADE's own repository only): `api-contract.json` must
// match the routes (decision 0003 point 15), and once SHADE has a release (a version with a date in the SDK contract's
// `releases`, decision 0012), the SDK contract and the API snapshot are compared with the release tag's (`v<version>`):
// a name the SDK promised that is gone from its contract, or a breaking change to /api/v1, stops the release.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { tmpdir } from 'node:os'
import { gunzipSync } from 'node:zlib'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { contractChanges, contractMessage } from '../apps/api/src/http/api-contract.ts'
import { compareVersions } from '../shade/kernel/modules/compat.ts'
import { lastRelease } from '../shade/module-sdk/contract.ts'
import { releasedContractProblems } from '../shade/module-sdk/contract-guards.ts'
import { pnpmCommand } from './pnpm.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

/** The folders that hold workspace packages (pnpm-workspace.yaml), without the apps and tests. */
const packageFolders = repo => ['shade', 'shade/module-sdk', ...(existsSync(join(repo, 'packages')) ? readdirSync(join(repo, 'packages')).map(name => `packages/${name}`) : [])]

/** npm's public registry, where the packages go unless `--registry` names another. */
export const NPM_REGISTRY = 'https://registry.npmjs.org/'

const readJson = file => JSON.parse(readFileSync(file, 'utf8'))
const posix = path => path.split(sep).join('/')

/** SHADE's version (shade/kernel/version.ts): every package published moves with it (decision 0005). */
export function shadeVersion(repo = root) {
  const match = /SHADE_VERSION = '([^']+)'/.exec(readFileSync(join(repo, 'shade/kernel/version.ts'), 'utf8'))
  if (!match) throw new Error('No SHADE_VERSION in shade/kernel/version.ts')
  return match[1]
}

/**
 * SHADE's licence (decision 0005, amended 28 October 2026): every package Apache-2.0, under the repository's LICENSE
 * (the Apache License's text) and NOTICE (which a fork keeps, section 4(d)), packed into each package as they are.
 */
export const LICENCE = 'Apache-2.0'
/** Whether a text is the Apache License 2.0, by its title and version lines. */
export const isApacheLicence = text => /^\s*Apache License\s*\r?\n\s*Version 2\.0, January 2004\s*\r?\n/.test(text)
/** The first line of SHADE's NOTICE. */
export const NOTICE_TITLE = 'SHADE'

/** Every folder of the workspace with a package.json, the root ('.') first, by pnpm-workspace.yaml's patterns. */
export function allPackageFolders(repo = root) {
  const yaml = existsSync(join(repo, 'pnpm-workspace.yaml')) ? readFileSync(join(repo, 'pnpm-workspace.yaml'), 'utf8') : ''
  const patterns = [...(/^packages:\r?\n((?:[ \t]+-.*(?:\r?\n|$))+)/m.exec(yaml)?.[1] ?? '').matchAll(/-\s*['"]?([^'"\r\n]+?)['"]?\s*$/gm)].map(match => match[1])
  const folders = patterns.flatMap(pattern => pattern.endsWith('/*')
    ? (existsSync(join(repo, pattern.slice(0, -2))) ? readdirSync(join(repo, pattern.slice(0, -2))).map(name => `${pattern.slice(0, -2)}/${name}`).sort() : [])
    : [pattern])
  return ['.', ...folders].filter(folder => existsSync(join(repo, folder, 'package.json')))
}

/**
 * What is wrong with the packages' licence (decision 0005): no LICENSE at the root, or one that isn't the Apache
 * License; no NOTICE, or one that isn't SHADE's; a `license` field other than Apache-2.0; a package with a licence file
 * of its own, which would go out instead of the repository's.
 */
export function licenceProblems(repo = root) {
  const problems = []
  const licence = join(repo, 'LICENSE')
  if (!existsSync(licence)) problems.push('There is no LICENSE at the root')
  else if (!isApacheLicence(readFileSync(licence, 'utf8'))) problems.push('LICENSE is not the Apache License 2.0')
  const notice = join(repo, 'NOTICE')
  if (!existsSync(notice)) problems.push('There is no NOTICE at the root')
  else if (readFileSync(notice, 'utf8').split(/\r?\n/, 1)[0] !== NOTICE_TITLE) problems.push(`NOTICE does not start with ${NOTICE_TITLE}`)
  for (const folder of allPackageFolders(repo)) {
    const { name = folder, license } = readJson(join(repo, folder, 'package.json'))
    if (license !== LICENCE) problems.push(`${name} (${folder}): its package.json says license ${JSON.stringify(license)}, not ${LICENCE}`)
    if (folder === '.') continue
    for (const own of ['LICENSE.md', 'NOTICE']) {
      if (existsSync(join(repo, folder, own))) problems.push(`${name} (${folder}): it has its own ${own}; packages carry the repository's LICENSE and NOTICE`)
    }
  }
  return problems
}

/** The workspace's packages: folder, manifest. */
export function workspacePackages(repo = root) {
  return packageFolders(repo).filter(folder => existsSync(join(repo, folder, 'package.json')))
    .map(folder => ({ folder, manifest: readJson(join(repo, folder, 'package.json')) }))
}

/** The manifests of the packages above a file, nearest first, within the repository. */
function ownersOf(file, repo) {
  const owners = []
  for (let dir = dirname(file); dir.startsWith(repo); dir = dirname(dir)) {
    if (existsSync(join(dir, 'package.json'))) owners.push(readJson(join(dir, 'package.json')))
    if (dirname(dir) === dir) break
  }
  if (!owners.length) throw new Error(`No package.json above ${file}`)
  return owners
}

/** The published workspace package that owns a file (the deepest package folder above it), or null. */
function publishedOwner(file, workspace, repo) {
  let found = null
  for (const each of workspace) {
    if (!each.manifest.publishConfig) continue
    const dir = join(repo, each.folder)
    if (file.startsWith(dir + sep) && (!found || dir.length > found.dir.length)) found = { ...each, dir }
  }
  return found
}

/** The code of a file that holds imports: a component's scripts (and its styles' @imports), else the whole file. */
function codeOf(file, text) {
  if (/\.(vue|svelte)$/.test(file)) return [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(match => match[1]).join('\n')
  if (file.endsWith('.astro')) {
    const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? ''
    return [front, ...[...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(match => match[1])].join('\n')
  }
  return text
}

/**
 * The modules code imports, read from its syntax tree (never from comments or strings): `import … from`, `import 'x'`,
 * `export … from`, `import('x')` with a literal, and `import x = require('x')`.
 */
export function importedModules(code) {
  const source = ts.createSourceFile('module.ts', code, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX)
  const found = new Set()
  const visit = (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) found.add(node.moduleSpecifier.text)
    else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) found.add(node.arguments[0].text)
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && ts.isStringLiteral(node.moduleReference.expression)) found.add(node.moduleReference.expression.text)
    // A type's import (`import('x').T`), as declaration files write them.
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) found.add(node.argument.literal.text)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return [...found]
}

/**
 * What a file refers to: the modules it imports (statically, re-exports, `import('x')` with a literal), the CSS it
 * `@import`s (also in a string, as a Tailwind input), and files and folders it reads beside itself
 * (`new URL('./x', import.meta.url)`).
 */
export function referencesOf(file, text) {
  const code = codeOf(file, text)
  const specifiers = /\.(css)$/.test(file) ? [] : importedModules(code)
  const css = [...text.matchAll(/@import\s+(?:url\()?["'](\.{1,2}\/[^"']+)["']/g)].map(match => match[1])
  const assets = [...text.matchAll(/new URL\(\s*["'](\.{1,2}\/?[^"']*)["']\s*,\s*import\.meta\.url\s*\)/g)].map(match => match[1])
  return { specifiers: [...new Set([...specifiers, ...css])], assets: [...new Set(assets)] }
}

const EXTENSIONS = ['', '.ts', '.tsx', '.mts', '.js', '.mjs', '.json', '.vue', '.astro', '.svelte', '.css', '/index.ts', '/index.js', '/index.mjs']

/** The file a relative specifier names, as TypeScript and Vite resolve it (`./x` → `./x.ts`, `./x.js` → `./x.ts`). */
function resolveRelative(from, specifier) {
  const base = resolve(dirname(from), specifier)
  for (const candidate of [...EXTENSIONS.map(ext => base + ext), base.replace(/\.js$/, '.ts'), base.replace(/\.mjs$/, '.mts')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return resolve(candidate)
  }
  return null
}

/** Every file under a folder, tests and dependencies left out. */
function filesIn(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name))
    .filter(file => !/(^|[\\/])node_modules[\\/]|\.test\.tsx?$/.test(file) && !/^test[\\/]/.test(relative(dir, file)))
}

const isBuiltin = name => name.startsWith('node:') || builtinModules.includes(name)
/** Modules the host framework provides: Astro's, SvelteKit's, Nuxt's. */
const isFrameworkModule = name => /^(astro:|\$app\/|\$env\/|#)/.test(name)
/** The package a bare specifier names: `@scope/name/sub` → `@scope/name`. */
const packageName = specifier => specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0]

/**
 * The files a package's entry points reach, and the modules they import from outside, with the package that imports
 * each (whose package.json gives its version). Throws for a relative import that names no file. A file `stop` says
 * belongs elsewhere (another published package's) is not followed or taken.
 */
export function closureOf(entries, repo = root, stop = () => false) {
  const files = new Set()
  const bare = new Map()
  const queue = entries.map(entry => resolve(entry))
  while (queue.length) {
    const file = queue.pop()
    if (files.has(file)) continue
    files.add(file)
    // Its types, beside a JavaScript module.
    const types = file.replace(/\.mjs$/, '.d.mts')
    if (types !== file && existsSync(types)) files.add(types)
    if (!/\.(ts|tsx|mts|js|mjs|vue|astro|svelte|css)$/.test(file)) continue
    const { specifiers, assets } = referencesOf(file, readFileSync(file, 'utf8'))
    for (const specifier of specifiers) {
      if (specifier.startsWith('.')) {
        const target = resolveRelative(file, specifier)
        if (!target) throw new Error(`${posix(relative(repo, file))} imports ${specifier}, which is no file`)
        if (!stop(target)) queue.push(target)
      } else if (!isBuiltin(specifier) && !isFrameworkModule(specifier)) {
        const name = packageName(specifier)
        if (!bare.has(name)) bare.set(name, new Set())
        bare.get(name).add(file)
      }
    }
    for (const asset of assets) {
      const target = resolve(dirname(file), asset)
      if (!existsSync(target) || dirname(file).startsWith(target) || stop(target)) continue
      if (statSync(target).isDirectory()) for (const inside of filesIn(target)) files.add(inside)
      else files.add(target)
    }
  }
  return { files: [...files].sort(), bare }
}

/** The files an export or bin target names, relative to the package folder. */
function entryTargets(manifest) {
  const targets = []
  const walk = (value) => {
    if (typeof value === 'string') targets.push(value)
    else if (value && typeof value === 'object') for (const each of Object.values(value)) walk(each)
  }
  walk(manifest.exports ?? {})
  walk(manifest.bin ?? {})
  return [...new Set(targets)].filter(target => !target.includes('*'))
}

/** The strings an exports value maps a key to (a conditional export's every branch). */
function targetsOf(value) {
  if (typeof value === 'string') return [value]
  return value && typeof value === 'object' ? Object.values(value).flatMap(targetsOf) : []
}

/** A package's `exports` as entries (a string is the package's `.`). */
const exportEntries = exports => Object.entries(typeof exports === 'string' ? { '.': exports } : exports ?? {})

/**
 * The subpath (`./site/Image.astro`) a package's `exports` gives one of its files by (its path in the package,
 * `src/site/Image.astro`), or null: an exact entry first, else a pattern (`./site/*` → `./src/site/*`).
 */
export function exportedAs(exports, path) {
  const file = `./${path}`
  const entries = exportEntries(exports)
  for (const [key, value] of entries) if (!key.includes('*') && targetsOf(value).includes(file)) return key
  for (const [key, value] of entries) {
    if (!key.includes('*')) continue
    for (const target of targetsOf(value)) {
      const [prefix, suffix] = target.split('*')
      if (suffix === undefined || file.length < prefix.length + suffix.length || !file.startsWith(prefix) || !file.endsWith(suffix)) continue
      return key.replace('*', file.slice(prefix.length, file.length - suffix.length))
    }
  }
  return null
}

/** The file (`./x.ts`) a package's `exports` gives for a subpath (`./site/Image.astro`), or null. */
export function exportTarget(exports, subpath) {
  const entries = exportEntries(exports)
  const first = value => targetsOf(value)[0] ?? null
  for (const [key, value] of entries) if (key === subpath) return first(value)
  for (const [key, value] of entries) {
    const [prefix, suffix] = key.split('*')
    if (suffix === undefined || subpath.length < prefix.length + suffix.length || !subpath.startsWith(prefix) || !subpath.endsWith(suffix)) continue
    const target = first(value)
    if (target) return target.replace('*', subpath.slice(prefix.length, subpath.length - suffix.length))
  }
  return null
}

/**
 * How a package that another package of the release reaches into gives the files its `exports` don't:
 * `<name>/internal/<path>`, a TypeScript file by its path without `.ts` (`@shadestack/core/internal/kernel/context`).
 * Only in the package as published, and only when another package imports it so: the module SDK, made of core's files
 * (decision 0012). Never a name to rely on: the SDK's own entry points are the contract.
 */
export const INTERNAL_EXPORT = { './internal/*': './*.ts' }

/** A relative specifier for `to` seen from the file at `from` (both paths in the package), written as `ending` asks. */
function relativeSpecifier(from, to, ending) {
  let path = posix(relative(dirname(from), to))
  if (ending && path.endsWith(ending)) path = path.slice(0, -ending.length)
  return path.startsWith('.') ? path : `./${path}`
}

/** The test for a file of another published package than `manifest`'s: the files that package gives are not staged here. */
function foreignTo(manifest, workspace, repo) {
  return (file) => {
    const owner = publishedOwner(file, workspace, repo)
    return owner !== null && owner.manifest.name !== manifest.name
  }
}

/**
 * Where each staged file goes: its own files where they are in its folder, a file from outside it (of no published
 * package) at its repository path. A copied-in file that would land on one of its own files is a problem.
 */
function stagedLayout(dir, repo, files, manifest, problems) {
  const stagedPath = new Map(files.map(file => [file, posix(relative(file.startsWith(dir + sep) ? dir : repo, file))]))
  const own = new Set(files.filter(file => file.startsWith(dir + sep)).map(file => stagedPath.get(file)))
  for (const file of files) {
    if (!file.startsWith(dir + sep) && own.has(stagedPath.get(file))) problems.push(`${manifest.name}: ${posix(relative(repo, file))} would be staged at ${stagedPath.get(file)}, which the package has already`)
  }
  return stagedPath
}

/** An import into a file of another published package, written through that package; null (and a problem) when its exports don't give the file. */
function foreignSpecifier(specifier, file, target, plan) {
  const { workspace, repo, imports, problems } = plan
  const owner = publishedOwner(target, workspace, repo)
  const path = posix(relative(owner.dir, target))
  const exported = exportedAs(owner.manifest.exports, path)
  const subpath = exported ?? (/\.ts$/.test(path) && !/\.d\.ts$/.test(path) ? `./internal/${path.slice(0, -3)}` : null)
  if (!subpath) {
    problems.push(`${posix(relative(repo, file))} imports ${specifier}, a file of ${owner.manifest.name} that its exports don't give: export it there`)
    return null
  }
  const replacement = `${owner.manifest.name}${subpath.slice(1)}`
  imports.push({ specifier: replacement, provider: owner.manifest.name, file: target, internal: !exported })
  return replacement
}

/** What a relative import of `file` (staged at `to`) is written as when staged: through another package, or between files whose places differ; null when as it is. */
function rewriteFor(specifier, file, to, plan) {
  const { dir, stagedPath, foreign } = plan
  const base = resolve(dirname(file), specifier)
  const target = resolveRelative(file, specifier) ?? (existsSync(base) ? base : null)
  if (!target) return null
  // What resolving added to the specifier (`.ts`, `/index.ts`), so the new one is written the same way.
  const ending = target.startsWith(base) ? target.slice(base.length) : ''
  let replacement = null
  if (foreign(target)) {
    replacement = foreignSpecifier(specifier, file, target, plan)
  } else if (stagedPath.has(target) && file.startsWith(dir + sep) !== target.startsWith(dir + sep)) {
    // Between its own files and the ones copied in: their places relative to each other change.
    replacement = relativeSpecifier(to, stagedPath.get(target), ending)
  }
  return replacement !== null && replacement !== specifier ? replacement : null
}

/** The imports to rewrite in each staged file: into another published package (through it), and between files whose places differ. */
function stagedFiles(files, plan) {
  return files.map((file) => {
    const to = plan.stagedPath.get(file)
    const rewrites = []
    if (/\.(ts|tsx|mts|js|mjs|vue|astro|svelte|css)$/.test(file)) {
      const { specifiers, assets } = referencesOf(file, readFileSync(file, 'utf8'))
      for (const specifier of new Set([...specifiers.filter(each => each.startsWith('.')), ...assets])) {
        const replacement = rewriteFor(specifier, file, to, plan)
        if (replacement !== null) rewrites.push([specifier, replacement])
      }
    }
    return { from: file, to, ...(rewrites.length ? { rewrites } : {}) }
  })
}

/** What a dependency's spec is when packed: `workspace:*` is that package's version. */
function packedVersion(spec, name, versions) {
  return spec?.startsWith('workspace:') ? versions.get(name) : spec
}

/** Records one imported package as a dependency or peer of the package, from the importer's owner; false, with a problem, when the owner has neither. */
function takeDependency(name, importer, found, repo, versions, problems) {
  // The package that gives it, as Node finds it in the workspace: the importer's own, else one whose folder holds
  // that one (the module SDK, inside core's folder, uses core's drizzle-orm).
  const owners = ownersOf(importer, repo)
  const owner = owners.find(each => each.dependencies?.[name] || each.peerDependencies?.[name]) ?? owners[0]
  if (owner.dependencies?.[name]) {
    found.dependencies[name] = packedVersion(owner.dependencies[name], name, versions)
    return true
  }
  if (owner.peerDependencies?.[name]) {
    found.peerDependencies[name] = owner.peerDependencies[name]
    if (owner.peerDependenciesMeta?.[name]?.optional) found.peerDependenciesMeta[name] = { optional: true }
    return true
  }
  problems.push(`${posix(relative(repo, importer))} imports ${name}, which ${owner.name} does not depend on (only a devDependency, or none)`)
  return false
}

/** The dependencies and peers of the package: for each bare import (not of the package itself), the first importer whose owner declares it. */
function dependenciesOf(bare, manifest, repo, versions, problems) {
  const found = { dependencies: {}, peerDependencies: {}, peerDependenciesMeta: {} }
  for (const [name, importers] of [...bare].sort(([a], [b]) => a < b ? -1 : 1)) {
    if (name === manifest.name) continue
    for (const importer of importers) {
      if (takeDependency(name, importer, found, repo, versions, problems)) break
    }
  }
  return found
}

/** The package.json as published: the manifest's fields, real versions for what it imports, the registry. */
function packageJsonOf(manifest, registry, provide, found) {
  const { dependencies, peerDependencies, peerDependenciesMeta } = found
  return {
    name: manifest.name,
    version: manifest.version,
    license: manifest.license,
    type: manifest.type ?? 'module',
    ...(manifest.description ? { description: manifest.description } : {}),
    exports: provide.length ? { ...manifest.exports, ...INTERNAL_EXPORT } : manifest.exports ?? {},
    ...(manifest.bin ? { bin: manifest.bin } : {}),
    dependencies: Object.fromEntries(Object.entries(dependencies).sort(([a], [b]) => a < b ? -1 : 1)),
    ...(Object.keys(peerDependencies).length ? { peerDependencies } : {}),
    ...(Object.keys(peerDependenciesMeta).length ? { peerDependenciesMeta } : {}),
    publishConfig: { ...manifest.publishConfig, ...(registry ? { registry } : {}) }
  }
}

/**
 * What is wrong with a package's name or description (decision 0016 (names: 0005)): neither says "plugin". The
 * `@shadestack` scope is settled and no package is a plugin, so a new package whose name or description carries
 * the word is refused here.
 */
export function namingProblems(manifest) {
  const problems = []
  for (const field of ['name', 'description']) {
    if (/\bplugins?\b/i.test(manifest[field] ?? '')) {
      problems.push(`${manifest.name ?? '(no name)'}: its ${field} says "plugin"; SHADE's packages are modules, and no package name or description says plugin (decision 0016 (names: 0005))`)
    }
  }
  return problems
}

/** What is wrong with the package itself: its licence, being public, its name, and its version. */
function manifestProblems({ folder, manifest }, workspace, version, repo) {
  const problems = []
  if (!manifest.license) problems.push(`${manifest.name}: its package.json has no license`)
  if (manifest.publishConfig?.access !== 'public') problems.push(`${manifest.name}: its publishConfig says access ${JSON.stringify(manifest.publishConfig?.access)}, not "public": frontends and modules install it from npm`)
  problems.push(...namingProblems(manifest))
  problems.push(...releaseVersionProblems({ folder, manifest }, workspace, version, repo))
  return problems
}

/** What is wrong with the package's version: it is not SHADE's. */
function releaseVersionProblems({ manifest }, workspace, version) {
  return manifest.version !== version ? [`${manifest.name} is ${manifest.version}; SHADE is ${version}, and its packages move with it`] : []
}

/** What is wrong with the versions it depends on: none, or a package that is not published. */
function dependencyProblems(manifest, dependencies, workspace) {
  const problems = []
  for (const [name, spec] of Object.entries(dependencies)) {
    if (!spec || String(spec).startsWith('workspace:')) problems.push(`${manifest.name}: no version for ${name}`)
    const workspacePackage = workspace.find(each => each.manifest.name === name)
    if (workspacePackage && !workspacePackage.manifest.publishConfig) problems.push(`${manifest.name} depends on ${name}, which is not published (no publishConfig)`)
  }
  return problems
}

/**
 * The package as it is published, staged as its folder: its files (repository path → path in the package, with the
 * specifiers to rewrite in each), the files of other published packages it imports (`imports`: through those
 * packages), the files copied in from outside it (`copied`), and its package.json, with real versions for what it
 * imports. `provide`: files of this package that another package of the release imports through `INTERNAL_EXPORT`;
 * they are staged too, and its exports gain it.
 */
export function stagePlan({ folder, manifest }, workspace, version, registry, repo = root, provide = []) {
  const dir = join(repo, folder)
  const problems = []
  const foreign = foreignTo(manifest, workspace, repo)
  const { files: reached, bare } = closureOf([...entryTargets(manifest).map(target => join(dir, target)), ...provide], repo, foreign)
  // Its changelog and readme go with it.
  const files = [...reached, ...['CHANGELOG.md', 'README.md'].map(name => join(dir, name)).filter(file => existsSync(file) && !reached.includes(file))]
  const stagedPath = stagedLayout(dir, repo, files, manifest, problems)
  const versions = new Map(workspace.map(each => [each.manifest.name, each.manifest.version]))

  const imports = []
  const staged = stagedFiles(files, { dir, repo, workspace, stagedPath, foreign, imports, problems })
  const found = dependenciesOf(bare, manifest, repo, versions, problems)
  // A package whose files it imports, at its exact version: they are released together.
  for (const { provider } of imports) found.dependencies[provider] = versions.get(provider)
  for (const name of Object.keys(found.dependencies)) delete found.peerDependencies[name]
  const packageJson = packageJsonOf(manifest, registry, provide, found)
  problems.push(...manifestProblems({ folder, manifest }, workspace, version, repo))
  problems.push(...dependencyProblems(manifest, { ...found.dependencies, ...found.peerDependencies }, workspace))
  const copied = files.filter(file => !file.startsWith(dir + sep)).map(file => posix(relative(repo, file)))
  return { packageJson, files: staged, imports, copied, problems }
}

/**
 * The plans of every package to publish: each staged as its folder, then each package that another one imports files
 * of through `INTERNAL_EXPORT` staged again with those files (core, for the module SDK).
 */
export function stagePlans(releasing, workspace, version, registry, repo = root) {
  const plans = new Map(releasing.map(each => [each.manifest.name, stagePlan(each, workspace, version, registry, repo)]))
  const provide = new Map()
  for (const plan of plans.values()) {
    for (const { provider, file, internal } of plan.imports) if (internal) provide.set(provider, [...provide.get(provider) ?? [], file])
  }
  for (const [name, files] of provide) {
    const each = releasing.find(candidate => candidate.manifest.name === name)
    if (each) plans.set(name, stagePlan(each, workspace, version, registry, repo, [...new Set(files)].sort()))
  }
  return plans
}

/** The problems with a staged package's files: imports that resolve outside it, or to modules it does not declare. */
export function stagedProblems(stage, packageJson) {
  const declared = new Set([packageJson.name, ...Object.keys(packageJson.dependencies ?? {}), ...Object.keys(packageJson.peerDependencies ?? {})])
  const problems = []
  for (const file of filesIn(stage)) {
    if (!/\.(ts|tsx|mts|js|mjs|vue|astro|svelte|css)$/.test(file)) continue
    const { specifiers } = referencesOf(file, readFileSync(file, 'utf8'))
    for (const specifier of specifiers) {
      if (specifier.startsWith('.')) {
        const target = resolveRelative(file, specifier)
        if (!target || !target.startsWith(stage + sep)) problems.push(`${packageJson.name}: ${posix(relative(stage, file))} imports ${specifier}, which is not in the package`)
      } else if (!isBuiltin(specifier) && !isFrameworkModule(specifier) && !declared.has(packageName(specifier))) {
        problems.push(`${packageJson.name}: ${posix(relative(stage, file))} imports ${specifier}, which it does not depend on`)
      }
    }
  }
  if (JSON.stringify(packageJson).includes('workspace:')) problems.push(`${packageJson.name}: its package.json still says workspace:`)
  return problems
}

/**
 * What is wrong with a package as packed (its tarball's paths, `listed`), besides its imports (`stagedProblems`): a
 * file of another published workspace package in it (the SDK holding core's files, decision 0005), a package it
 * imports files of that is not a dependency at SHADE's exact version, and an import of another package's file that
 * the other package as published doesn't give (its exports lead to no file it holds).
 */
export function packedProblems(plan, listed, plans, workspace, version, repo = root) {
  const { name } = plan.packageJson
  const problems = []
  const byPath = new Map(plan.files.map(file => [file.to, file.from]))
  const held = new Map()
  for (const path of listed) {
    const from = byPath.get(path)
    const owner = from ? publishedOwner(from, workspace, repo) : null
    if (owner && owner.manifest.name !== name) held.set(owner.manifest.name, [...held.get(owner.manifest.name) ?? [], path])
  }
  for (const [other, paths] of held) problems.push(`${name} holds ${paths.length} files of ${other} (${paths.slice(0, 3).join(', ')}${paths.length > 3 ? ', …' : ''}): import them through ${other}`)
  for (const { specifier, provider, file } of plan.imports) {
    const spec = plan.packageJson.dependencies?.[provider]
    if (spec !== version) problems.push(`${name} imports ${specifier} but depends on ${provider} ${spec ?? 'not at all'}, not on SHADE's version ${version} exactly`)
    const given = plans.get(provider)
    const target = given ? exportTarget(given.packageJson.exports, `.${specifier.slice(provider.length)}`) : null
    if (!given?.files.some(each => each.from === file && `./${each.to}` === target)) problems.push(`${name} imports ${specifier}, which ${provider} as published doesn't give`)
  }
  return problems
}

/** The paths in a gzipped tarball, read with Node alone (each file's 512-byte header: name, size, type, prefix). */
export function tarballPaths(file) {
  return [...tarballEntries(file).keys()]
}

/** The files in a gzipped tarball: path → text. */
export function tarballEntries(file) {
  const data = gunzipSync(readFileSync(file))
  const entries = new Map()
  let at = 0
  while (at + 512 <= data.length) {
    const header = data.subarray(at, at + 512)
    if (header.every(byte => byte === 0)) break
    const text = (start, length) => {
      const field = header.subarray(start, start + length)
      const end = field.indexOf(0)
      return field.subarray(0, end < 0 ? length : end).toString('utf8')
    }
    const name = text(0, 100)
    const prefix = text(345, 155)
    const size = Number.parseInt(text(124, 12).trim() || '0', 8)
    const type = text(156, 1)
    if (type === '0' || type === '') entries.set(prefix ? `${prefix}/${name}` : name, data.subarray(at + 512, at + 512 + size).toString('utf8'))
    at += 512 + Math.ceil(size / 512) * 512
  }
  return entries
}

/** Runs pnpm in `cwd` (scripts/pnpm.mjs says which one): its output, or an error when it fails. */
function pnpm(args, cwd) {
  const { command, args: all, shell } = pnpmCommand(args)
  return run(command, all, cwd, shell)
}

function run(command, args, cwd, shell = false) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', shell })
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed in ${cwd}:\n${result.stdout}\n${result.stderr}`)
  return result.stdout
}

const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A staged file's text with its specifiers rewritten, each where it stands quoted. */
function rewritten(text, rewrites) {
  return rewrites.reduce((result, [from, to]) => result.replace(new RegExp(`(['"])${escape(from)}\\1`, 'g'), `$1${to}$1`), text)
}

/** A TypeScript module's path, not a declaration file's. */
const isTypeScript = path => /\.(ts|tsx|mts)$/.test(path) && !/\.d\.[cm]?ts$/.test(path)
/** The JavaScript file a TypeScript one is built into: `x.ts`, `x.tsx` → `x.js`, `x.mts` → `x.mjs`. */
export const builtPath = path => path.replace(/\.mts$/, '.mjs').replace(/\.tsx?$/, '.js')
/** Its declaration file: `x.ts`, `x.tsx` → `x.d.ts`, `x.mts` → `x.d.mts`. */
const declarationPath = path => path.replace(/\.mts$/, '.d.mts').replace(/\.tsx?$/, '.d.ts')

/**
 * A package's `exports` as published: a TypeScript target becomes its built JavaScript with its declarations,
 * `{ types, default }` (in a conditional export too); everything else (CSS, JSON, components, patterns) as it is.
 */
export function builtExports(exports) {
  if (typeof exports === 'string') return isTypeScript(exports) || /\/\*\.tsx?$/.test(exports) ? { types: declarationPath(exports), default: builtPath(exports) } : exports
  if (!exports || typeof exports !== 'object') return exports
  return Object.fromEntries(Object.entries(exports).map(([key, value]) => [key, builtExports(value)]))
}

/** Its bin as published: a TypeScript target becomes its built JavaScript. */
const builtBin = bin => bin && Object.fromEntries(Object.entries(typeof bin === 'string' ? { '': bin } : bin).map(([name, target]) => [name, isTypeScript(target) ? builtPath(target) : target]))

/** The tsconfig.json that applies to a package folder: its own, else the nearest above it, else the base one. */
function tsconfigFor(folder, repo) {
  for (let dir = join(repo, folder); dir.startsWith(repo); dir = dirname(dir)) {
    if (existsSync(join(dir, 'tsconfig.json'))) return join(dir, 'tsconfig.json')
    if (dirname(dir) === dir) break
  }
  return join(repo, 'tsconfig.base.json')
}

/**
 * Links a staged package's `node_modules` to the modules Node would find from its folder in the repository: its own
 * folder's, then those of the folders above it (the module SDK uses core's drizzle-orm). Returns the links made.
 */
function linkModules(stage, folder, repo) {
  const links = []
  const into = join(stage, 'node_modules')
  const link = (target, path) => {
    if (existsSync(path)) return
    mkdirSync(dirname(path), { recursive: true })
    symlinkSync(target, path, 'junction')
    links.push(path)
  }
  for (let dir = join(repo, folder); dir.startsWith(repo); dir = dirname(dir)) {
    const modules = join(dir, 'node_modules')
    if (existsSync(modules)) {
      for (const name of readdirSync(modules)) {
        if (name.startsWith('.')) continue
        if (name.startsWith('@')) for (const inner of readdirSync(join(modules, name))) link(join(modules, name, inner), join(into, name, inner))
        else link(join(modules, name), join(into, name))
      }
    }
    if (dirname(dir) === dir) break
  }
  return links
}

/** Removes links made by `linkModules`, never what they point at. */
function unlink(links) {
  for (const path of links.reverse()) if (existsSync(path) || lstatSync(path, { throwIfNoEntry: false })) unlinkSync(path)
}

/**
 * Builds a staged package's TypeScript where it stands (decision 0005): JavaScript, whose relative imports end in
 * `.js` (`rewriteRelativeImportExtensions`), and declaration files, from one TypeScript program over the staged files
 * with the package's own compiler options. Bare imports resolve as Node would from the package's folder in the
 * repository; another package's `internal/*` files (`INTERNAL_EXPORT`) from its folder there. Then the TypeScript
 * sources go, and the components, scripts and declarations that named one (`./x.ts`, `new URL('./x.ts', …)`) name its
 * JavaScript instead. Returns what is wrong: errors in the declarations, which a consumer would see.
 */
export function buildStaged(stage, folder, name, workspace, repo = root) {
  const sources = filesIn(stage).filter(isTypeScript)
  if (!sources.length) return []
  const config = ts.getParsedCommandLineOfConfigFile(tsconfigFor(folder, repo), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} })
  const paths = Object.fromEntries(workspace.filter(each => each.manifest.publishConfig).map(each => [`${each.manifest.name}/internal/*`, [`${join(repo, each.folder)}/*`]]))
  const options = {
    ...config?.options,
    noEmit: false,
    emitDeclarationOnly: false,
    declaration: true,
    declarationMap: false,
    sourceMap: false,
    inlineSourceMap: false,
    rewriteRelativeImportExtensions: true,
    noEmitOnError: false,
    incremental: false,
    composite: false,
    outDir: undefined,
    rootDir: stage,
    paths
  }
  const links = linkModules(stage, folder, repo)
  try {
    const program = ts.createProgram(sources, options)
    // Only the staged files: what the program reaches in the repository (another package's internal files) is read for
    // its types, never written.
    const staged = sources.map(source => program.getSourceFile(source)).filter(Boolean)
    const problems = staged.flatMap(file => [...program.emit(file).diagnostics, ...program.getDeclarationDiagnostics(file)])
      .filter(diagnostic => diagnostic.category === ts.DiagnosticCategory.Error)
      .map(diagnostic => `${name}: building ${diagnostic.file ? posix(relative(stage, diagnostic.file.fileName)) : 'it'}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`)
    for (const source of sources) {
      if (!existsSync(builtPath(source))) problems.push(`${name}: building ${posix(relative(stage, source))} wrote no JavaScript`)
      else rmSync(source)
    }
    // What still names a TypeScript file that is now JavaScript: components, scripts, declarations, and the files a
    // module reads beside itself.
    for (const file of filesIn(stage)) {
      if (!/\.(js|mjs|vue|astro|svelte|d\.ts|d\.mts)$/.test(file)) continue
      const { specifiers, assets } = referencesOf(file, readFileSync(file, 'utf8'))
      const rewrites = [...new Set([...specifiers, ...assets])]
        .filter(specifier => specifier.startsWith('.') && isTypeScript(specifier) && existsSync(resolve(dirname(file), builtPath(specifier))))
        .map(specifier => [specifier, builtPath(specifier)])
      if (rewrites.length) writeFileSync(file, rewritten(readFileSync(file, 'utf8'), rewrites))
    }
    return problems
  } finally {
    unlink(links)
  }
}

/** The tarball's paths as the plan names them: a built file by its TypeScript source, declarations left out. */
function sourcePaths(listed, plan) {
  const sources = new Map(plan.files.filter(file => isTypeScript(file.to)).map(file => [builtPath(file.to), file.to]))
  return listed.filter(path => !/\.d\.[cm]?ts$/.test(path)).map(path => sources.get(path) ?? path)
}

/** An error a load check accepts: a module only a framework or a bundler gives (`astro:`, `.vue`, `.css`…). */
const bundlerOnly = message => /ERR_UNKNOWN_FILE_EXTENSION.*\.(vue|astro|svelte|css)\b|Unknown file extension "\.(vue|astro|svelte|css)"|ERR_UNSUPPORTED_ESM_URL_SCHEME|Cannot find (package|module) '(astro:|\$app\/|\$env\/|#)/s.test(message)

/**
 * Whether the packages as packed load on plain Node from `node_modules`, as a site or a module installs them: each
 * tarball unpacked into a scratch project, the modules they depend on linked from the repository, every JavaScript
 * entry of every package imported, and every bin run with `help`. Node refuses TypeScript under `node_modules`
 * (ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING), so this is what fails if a package ships source.
 */
export function nodeLoadProblems(results, work, workspace, repo = root) {
  const project = join(work, 'node-check')
  const modules = join(project, 'node_modules')
  const links = []
  const problems = []
  try {
    mkdirSync(modules, { recursive: true })
    writeFileSync(join(project, 'package.json'), '{ "type": "module", "private": true }\n')
    for (const result of results) {
      const dir = join(modules, result.name)
      for (const [path, text] of tarballEntries(result.tarball)) {
        const file = join(dir, path.replace(/^package\//, ''))
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, text)
      }
    }
    for (const result of results) {
      const folder = workspace.find(each => each.manifest.name === result.name)?.folder
      if (!folder) continue
      for (const name of [...Object.keys(result.dependencies ?? {}), ...Object.keys(result.peerDependencies ?? {})]) {
        const path = join(modules, name)
        if (existsSync(path)) continue
        for (let dir = join(repo, folder); dir.startsWith(repo); dir = dirname(dir)) {
          const target = join(dir, 'node_modules', name)
          if (existsSync(target)) {
            mkdirSync(dirname(path), { recursive: true })
            symlinkSync(target, path, 'junction')
            links.push(path)
            break
          }
          if (dirname(dir) === dir) break
        }
      }
    }
    const entries = results.flatMap(result => exportEntries(result.exports)
      .filter(([key]) => !key.includes('*'))
      // Every entry that leads to code, JavaScript or (wrongly) TypeScript; CSS, JSON and components are the bundler's.
      .flatMap(([key, value]) => targetsOf(value).some(target => /\.(m?js|tsx?|mts)$/.test(target) && !/\.d\.[cm]?ts$/.test(target)) ? [`${result.name}${key.slice(1)}`] : []))
    const script = `const failed = {}\nfor (const entry of ${JSON.stringify(entries)}) {\n  try { await import(entry) } catch (error) { failed[entry] = String(error?.code ?? '') + ' ' + String(error?.message ?? error) }\n}\nconsole.log(JSON.stringify(failed))\n`
    writeFileSync(join(project, 'check.mjs'), script)
    const loaded = spawnSync(process.execPath, ['check.mjs'], { cwd: project, encoding: 'utf8', timeout: 120_000 })
    const failed = loaded.status === 0 ? JSON.parse(loaded.stdout.trim().split('\n').pop() || '{}') : { all: `${loaded.error?.message ?? ''} ${loaded.stderr}` }
    for (const [entry, message] of Object.entries(failed)) if (!bundlerOnly(message)) problems.push(`${entry} does not load on Node from node_modules: ${message.slice(0, 300)}`)
    for (const result of results) {
      for (const [name, target] of Object.entries(result.bin ?? {})) {
        // A bin may answer `help` with its usage and a non-zero exit; what counts is that it loads and runs.
        const ran = spawnSync(process.execPath, [join(modules, result.name, target), 'help'], { cwd: project, encoding: 'utf8', timeout: 60_000 })
        if (ran.error || ran.signal || /\bERR_[A-Z_]+\b|^\s+at .+:\d+:\d+\)?$/m.test(ran.stderr)) problems.push(`${result.name}: its bin ${name || result.name} fails on Node from node_modules: ${`${ran.error?.message ?? ''} ${ran.stderr}`.trim().slice(0, 300)}`)
      }
    }
    return problems
  } finally {
    unlink(links)
  }
}

/**
 * The npm dist-tag a version publishes under: everything before a stable 0.1.0 — every prerelease and every
 * 0.0.x — goes to `next`, never `latest`; from a stable 0.1.0 on, `latest`.
 */
export const distTag = version => (String(version).includes('-') || compareVersions(String(version), '0.1.0') < 0 ? 'next' : 'latest')

/**
 * What is wrong with publishing `version` under its dist-tag: a version that would go to `latest` before a
 * `v0.1.0` tag exists (`tags`, the repository's). Everything stays on `next` until 0.1.0.
 */
export function distTagProblems(version, tags) {
  if (distTag(version) !== 'latest') return []
  return tags.includes('v0.1.0') ? [] : [`${version} would publish under the latest tag, but there is no v0.1.0 tag yet: everything stays on next until 0.1.0`]
}

/** The repository's tags (`git tag --list`), for the dist-tag gate. */
export function gitTags(repo = root) {
  const result = spawnSync('git', ['tag', '--list'], { cwd: repo, encoding: 'utf8' })
  return result.status === 0 ? result.stdout.split('\n').filter(Boolean) : []
}

/**
 * The release train (decision 0012 point 7): every published package on SHADE's version line moves to `version`
 * in one commit, so the packages never drift apart on npm. Writes the version into each published package's
 * package.json and commits those files together; returns the packages it moved (empty when none did).
 */
export function bumpTrain({ repo = root, version, releasing, log = console.info }) {
  const moved = []
  const files = []
  for (const each of releasing) {
    if (each.manifest.version === version) continue
    const file = join(repo, each.folder, 'package.json')
    const manifest = readJson(file)
    manifest.version = version
    writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`)
    files.push(file)
    moved.push(`${each.manifest.name} ${each.manifest.version} → ${version}`)
  }
  if (moved.length) {
    const add = spawnSync('git', ['add', ...files.map(file => relative(repo, file))], { cwd: repo, encoding: 'utf8' })
    if (add.status !== 0) throw new Error(`git add failed:\n${add.stdout}\n${add.stderr}`)
    const commit = spawnSync('git', ['commit', '-m', `chore(release): move the published packages to ${version} in one commit`, '-m', 'Generated by Mistral Vibe.\nCo-Authored-By: Mistral Vibe <vibe@mistral.ai>'], { cwd: repo, encoding: 'utf8' })
    if (commit.status !== 0) throw new Error(`git commit failed:\n${commit.stdout}\n${commit.stderr}`)
    for (const line of moved) log(`Bumped ${line}`)
    log(`One commit moved every published package to ${version}`)
  }
  return moved
}

/**
 * Stages, packs and checks every package to publish; unless it is a dry run, publishes them. With `bump`, first
 * moves every published package to SHADE's version in one commit (the release train, decision 0012 point 7).
 * Returns what it did.
 */
export function releasePackages({ dryRun = true, registry = NPM_REGISTRY, repo = root, log = console.info, contracts = repo === root, bump = false } = {}) {
  if (!/^https:\/\//.test(registry)) throw new Error(`The registry must be an https:// address, not ${registry}`)
  const refused = dryRun ? [] : publishProblems(registry)
  if (refused.length) throw new Error(`Not publishing:\n- ${refused.join('\n- ')}`)
  const version = shadeVersion(repo)
  const workspace = workspacePackages(repo)
  const releasing = workspace.filter(each => each.manifest.publishConfig)
  if (bump) bumpTrain({ repo, version, releasing, log })
  const work = mkdtempSync(join(tmpdir(), 'shade-release-'))
  const results = []
  const problems = []
  try {
    problems.push(...licenceProblems(repo))
    if (contracts) problems.push(...releaseContractProblems(repo))
    const plans = stagePlans(releasing, workspace, version, registry, repo)
    for (const each of releasing) {
      const plan = plans.get(each.manifest.name)
      problems.push(...plan.problems)
      const stage = join(work, 'stage', each.manifest.name.replace('/', '__'))
      for (const { from, to, rewrites } of plan.files) {
        mkdirSync(dirname(join(stage, to)), { recursive: true })
        if (rewrites) writeFileSync(join(stage, to), rewritten(readFileSync(from, 'utf8'), rewrites))
        else copyFileSync(from, join(stage, to))
      }
      // SHADE's licence (decision 0005): the repository's LICENSE and NOTICE.
      for (const file of ['LICENSE', 'NOTICE']) if (existsSync(join(repo, file))) copyFileSync(join(repo, file), join(stage, file))
      // Built: JavaScript and declarations, never TypeScript source, which Node won't run from node_modules (decision 0005).
      problems.push(...buildStaged(stage, each.folder, each.manifest.name, workspace, repo))
      const published = { ...plan.packageJson, exports: builtExports(plan.packageJson.exports), ...(plan.packageJson.bin ? { bin: builtBin(plan.packageJson.bin) } : {}) }
      writeFileSync(join(stage, 'package.json'), `${JSON.stringify(published, null, 2)}\n`)
      problems.push(...stagedProblems(stage, published))
      const out = join(work, 'tarballs')
      mkdirSync(out, { recursive: true })
      const before = new Set(readdirSync(out))
      pnpm(['pack', '--pack-destination', out], stage)
      const tarball = readdirSync(out).find(name => !before.has(name))
      if (!tarball) throw new Error(`pnpm pack wrote no tarball for ${each.manifest.name}`)
      const listed = tarballPaths(join(out, tarball)).map(path => path.replace(/^package\//, ''))
      const staged = filesIn(stage).map(file => posix(relative(stage, file)))
      const missing = staged.filter(path => !listed.includes(path))
      if (missing.length) problems.push(`${each.manifest.name}: the tarball leaves out ${missing.join(', ')}`)
      problems.push(...packedProblems(plan, sourcePaths(listed, plan), plans, workspace, version, repo))
      const packed = tarballEntries(join(out, tarball))
      const packedLicence = tarballLicence(packed)
      problems.push(...tarballProblems(each.manifest.name, packed), ...packedSecretProblems(each.manifest.name, packed))
      const through = [...new Set(plan.imports.map(entry => entry.provider))]
      results.push({ name: each.manifest.name, version: plan.packageJson.version, licence: packedLicence, files: listed.length, paths: listed, copied: plan.copied, through, tarball: join(out, tarball), dependencies: published.dependencies, peerDependencies: published.peerDependencies, exports: published.exports, bin: published.bin })
      log(`${each.manifest.name}@${plan.packageJson.version}: ${listed.length} files, ${Object.keys(plan.packageJson.dependencies).length} dependencies${through.length ? `, imports ${new Set(plan.imports.map(entry => entry.file)).size} files of ${through.join(', ')} through ${through.length > 1 ? 'them' : 'it'}` : ''}${plan.copied.length ? `, ${plan.copied.length} repository files copied in (${plan.copied.join(', ')})` : ''}`)
    }
    if (!problems.length) problems.push(...nodeLoadProblems(results, work, workspace, repo))
    if (problems.length) throw new Error(`Not ready to publish:\n- ${problems.join('\n- ')}`)
    if (dryRun) log(`Dry run: ${results.length} packages packed and checked for ${registry}, nothing published; --publish would publish ${results.map(each => each.name).join(', ')} under the ${distTag(version)} tag.`)
    else {
      for (const result of results) {
        const tag = distTag(result.version)
        pnpm(['publish', result.tarball, '--registry', registry, '--no-git-checks', '--tag', tag], repo)
        log(`Published ${result.name}@${result.version} to ${registry} under the ${tag} tag`)
      }
    }
    return results
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** The licence a packed package carries (decision 0005): its `license` field, its LICENSE and whether it has SHADE's NOTICE. */
export function tarballLicence(packed) {
  return {
    field: JSON.parse(packed.get('package/package.json') ?? '{}').license ?? null,
    file: packed.has('package/LICENSE') && isApacheLicence(packed.get('package/LICENSE')) ? LICENCE : null,
    notice: packed.get('package/NOTICE')?.split(/\r?\n/, 1)[0] === NOTICE_TITLE
  }
}

/**
 * What is wrong with a packed package's files (`packed`, from `tarballEntries`): a licence other than SHADE's, its
 * LICENSE or NOTICE missing, and TypeScript source left in it, which Node won't run from node_modules (decision 0005).
 */
export function tarballProblems(name, packed) {
  const problems = []
  const licence = tarballLicence(packed)
  if (licence.field !== LICENCE || licence.file !== LICENCE || !licence.notice) problems.push(`${name}: packed with license ${licence.field}, LICENSE ${licence.file ?? 'missing or not the Apache License'} and ${licence.notice ? 'NOTICE' : 'no NOTICE of SHADE\'s'}, not ${LICENCE} with both (decision 0005)`)
  const sources = [...packed.keys()].map(path => path.replace(/^package\//, '')).filter(isTypeScript)
  if (sources.length) problems.push(`${name}: packed with TypeScript source (${sources.join(', ')}), not built JavaScript (decision 0005)`)
  return problems
}

/** Files no package may carry: environment files, npm's and git's own, and keys. */
const SECRET_FILE = /(^|\/)(\.env(\.(?!example$)[^/]+)?|\.npmrc|\.git(\/.*)?|id_(rsa|ed25519|ecdsa)|[^/]+\.(pem|key|p12|pfx))$/
/** Secrets by their shape: private keys and the tokens of npm, GitHub, AWS, Stripe (live), Slack and Google. */
const SECRET_TEXT = [
  ['a private key', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/],
  ['an npm token', /\bnpm_[A-Za-z0-9]{36}\b/],
  ['a GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/],
  ['an AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['a live Stripe key', /\b[rs]k_live_[0-9A-Za-z]{24,}\b/],
  ['a Slack token', /\bxox[abprs]-[0-9A-Za-z-]{10,}\b/],
  ['a Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/]
]

/**
 * The secrets a packed package's files (`packed`, from `tarballEntries`) would publish: a file no package carries
 * (`.env`, `.npmrc`, a key), or text shaped like a private key or a token. gitleaks checks the repository's history;
 * this checks what actually goes to npm, built output included.
 */
export function packedSecretProblems(name, packed) {
  const problems = []
  for (const [path, text] of packed) {
    const file = path.replace(/^package\//, '')
    if (SECRET_FILE.test(file)) problems.push(`${name}: packs ${file}, a file no package may publish`)
    for (const [what, pattern] of SECRET_TEXT) if (pattern.test(text)) problems.push(`${name}: ${file} holds what looks like ${what}`)
  }
  return problems
}

/**
 * Why `--publish` may not publish here (decision 0005: nothing is published by hand): to npm's registry only from
 * GitHub Actions, with npm provenance on and the run able to sign it (`id-token: write`).
 */
export function publishProblems(registry, env = process.env) {
  if (registry !== NPM_REGISTRY) return []
  const problems = []
  if (env.GITHUB_ACTIONS !== 'true') problems.push('publishing to npm runs only in the release workflow on GitHub Actions, never by hand')
  if (env.NPM_CONFIG_PROVENANCE !== 'true') problems.push('publishing to npm needs provenance: NPM_CONFIG_PROVENANCE=true')
  if (!env.ACTIONS_ID_TOKEN_REQUEST_URL) problems.push('publishing to npm needs the run\'s identity token for provenance (permissions: id-token: write)')
  return problems
}

/** A file as a tag holds it (`git show <ref>:<path>`), or null when the tag or the file is not there. */
function gitShow(repo, ref, path) {
  const result = spawnSync('git', ['show', `${ref}:${path}`], { cwd: repo, encoding: 'utf8' })
  return result.status === 0 ? result.stdout : null
}

/** Why `api-contract.json` does not match the routes (`pnpm api:contract --check`), or null when it does. */
function apiContractCheck(repo) {
  const result = spawnSync(process.execPath, ['apps/api/src/console/api-contract.ts', '--check'], { cwd: repo, encoding: 'utf8' })
  return result.status === 0 ? null : `${result.stderr}${result.stdout}`.trim() || `exited with ${result.status}`
}

/**
 * What stops a release in the contracts: `api-contract.json` against the routes (decision 0003 point 15); from the
 * first release on (decision 0012 point 6), the SDK contract and the API snapshot against the last release tag's. No
 * tag is read before the first release. `show` and `checkApi` are for tests.
 */
export function releaseContractProblems(repo = root, { show = gitShow, checkApi = apiContractCheck } = {}) {
  const problems = []
  const api = checkApi(repo)
  if (api) problems.push(`api-contract.json does not match the routes: ${api}`)
  const sdk = readJson(join(repo, 'shade/module-sdk/contract.json'))
  const released = lastRelease(sdk)
  if (!released) return problems
  const tag = `v${released}`
  const tagged = (path) => {
    const text = show(repo, tag, path)
    if (text === null) problems.push(`SHADE ${released} is released, but ${tag}:${path} is not here to compare with: fetch the tags (git fetch --tags)`)
    return text === null ? null : JSON.parse(text)
  }
  const releasedSdk = tagged('shade/module-sdk/contract.json')
  if (releasedSdk) problems.push(...releasedContractProblems(releasedSdk, sdk))
  const releasedApi = tagged('api-contract.json')
  if (releasedApi) {
    const message = contractMessage(contractChanges(releasedApi, readJson(join(repo, 'api-contract.json'))), released)
    if (message) problems.push(message)
  }
  return problems
}

/**
 * The options of `pnpm release:packages` from its arguments: a dry run unless `--publish` is given; the registry from
 * `--registry`, else npm's public one; `--bump` moves every published package to SHADE's version in one commit first.
 * Throws on an argument it does not know, on `--registry` without a value, and on `--publish` with `--dry-run`.
 */
export function releaseOptions(args) {
  const known = new Set(['--dry-run', '--publish', '--registry', '--bump'])
  for (let i = 0; i < args.length; i++) {
    if (!known.has(args[i])) throw new Error(`Unknown argument ${args[i]}: use [--dry-run] or --publish [--registry <https URL>] [--bump]`)
    if (args[i] === '--registry') i++
  }
  const publish = args.includes('--publish')
  if (publish && args.includes('--dry-run')) throw new Error('Give --publish or --dry-run, not both')
  const at = args.indexOf('--registry')
  if (at >= 0 && !args[at + 1]) throw new Error('--registry needs an https:// address')
  return { dryRun: !publish, registry: at >= 0 ? args[at + 1] : NPM_REGISTRY, bump: args.includes('--bump') }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    releasePackages(releaseOptions(process.argv.slice(2)))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
