// Publishes the plugin SDK and the framework packages to RG Digital's package registry (decisions 0046, 0057):
//
//   pnpm release:packages [--dry-run]                         → packs every package and checks it, publishes nothing
//   pnpm release:packages --publish --registry <https URL>    → the same, then publishes each (the release runner only)
//
// Nothing is published without --publish: a registry in the environment is never enough.
// The registry comes from configuration: --registry, else SHADE_REGISTRY_URL; its token from the npm configuration
// the release runner has (`//<host>/:_authToken=${SHADE_REGISTRY_TOKEN}` in its .npmrc), never from this repository.
// The packages to publish are those whose package.json has `publishConfig`; they stay `private` in the workspace, so
// a stray `pnpm publish` refuses them and only this script, which sets the registry, publishes.
//
// Each package is staged first, as its folder, with exactly the files its entry points reach (followed through their
// imports), so nothing of the repository that it does not use goes out, and nothing it uses is left behind:
// - a file it imports from another published package (the plugin SDK, which is made of core's files, importing them)
//   is imported through that package, never copied: the relative import becomes `<package>/<subpath>`, by that
//   package's `exports`, else `<package>/internal/<path>` (`INTERNAL_EXPORT`, which that package then has as published,
//   with the files it gives so), and the package is a dependency at SHADE's exact version (decision 0057);
// - a file of no published package (a repository script the SDK's test database uses) is copied in, at its path in
//   the repository, and the imports between the files are rewritten to their places;
// - its dependencies are what its files import, at the versions their own package.json gives (`workspace:` → that
//   package's version);
// - then it is packed with pnpm, and the tarball is checked: the version is SHADE's, no `workspace:` is left, every
//   relative import resolves inside the package and every other import is a dependency, a peer, Node's own or the
//   framework's (`astro:`, `$app/`, `#imports`); it holds no file of another published package, and every file it
//   imports from one is given by that package as published, which it depends on at SHADE's exact version;
// - and it carries its own licence (decision 0073): the SDK and the framework packages their own LICENSE.md
//   (FSL-1.1-ALv2), core the root's (BUSL-1.1), with the matching `license` field.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { tmpdir } from 'node:os'
import { gunzipSync } from 'node:zlib'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = fileURLToPath(new URL('..', import.meta.url))

/** The folders that hold workspace packages (pnpm-workspace.yaml), without the apps and tests. */
const packageFolders = repo => ['shade', 'shade/plugin-sdk', ...(existsSync(join(repo, 'packages')) ? readdirSync(join(repo, 'packages')).map(name => `packages/${name}`) : [])]

const readJson = file => JSON.parse(readFileSync(file, 'utf8'))
const posix = path => path.split(sep).join('/')

/** SHADE's version (shade/platform/version.ts): every package published moves with it (decision 0057). */
export function shadeVersion(repo = root) {
  const match = /SHADE_VERSION = '([^']+)'/.exec(readFileSync(join(repo, 'shade/platform/version.ts'), 'utf8'))
  if (!match) throw new Error('No SHADE_VERSION in shade/platform/version.ts')
  return match[1]
}

/**
 * Each package's licence (decision 0073): the plugin SDK and the framework packages (`packages/`) FSL-1.1-ALv2, each
 * with its own LICENSE.md; everything else, core, the apps, the tests and the root, BUSL-1.1 under the root's
 * LICENSE.md. A licence text is known by its title.
 */
export const LICENCE_TITLES = {
  'BUSL-1.1': '# Business Source License 1.1',
  'FSL-1.1-ALv2': '# Functional Source License, Version 1.1, ALv2 Future License'
}
export const licenceFor = folder => folder === 'shade/plugin-sdk' || folder.startsWith('packages/') ? 'FSL-1.1-ALv2' : 'BUSL-1.1'
/** The licence a LICENSE.md text is, by its first line, or null. */
export const licenceOfText = text => Object.keys(LICENCE_TITLES).find(id => text.split(/\r?\n/, 1)[0] === LICENCE_TITLES[id]) ?? null
/** The LICENSE.md a package goes out with: its own, else the repository's. */
export const licenceFileOf = (folder, repo = root) => [join(repo, folder, 'LICENSE.md'), join(repo, 'LICENSE.md')].find(file => existsSync(file)) ?? null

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
 * What is wrong with the packages' licences (decision 0073): a `license` field other than the rule's, a LICENSE.md
 * (the package's own, else the root's) of another licence, an FSL text that differs from the others.
 */
export function licenceProblems(repo = root) {
  const problems = []
  const fslTexts = new Map()
  for (const folder of allPackageFolders(repo)) {
    const { name = folder, license } = readJson(join(repo, folder, 'package.json'))
    const expected = licenceFor(folder)
    if (license !== expected) problems.push(`${name} (${folder}): its package.json says license ${JSON.stringify(license)}, not ${expected}`)
    const file = licenceFileOf(folder, repo)
    const text = file ? readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : ''
    const found = file ? licenceOfText(text) : null
    if (found !== expected) problems.push(`${name} (${folder}): ${file ? posix(relative(repo, file)) : 'no LICENSE.md'} is ${found ?? 'no known licence'}, not ${expected}${expected === 'FSL-1.1-ALv2' ? ' (it needs its own LICENSE.md)' : ''}`)
    if (found === 'FSL-1.1-ALv2') fslTexts.set(folder, text)
  }
  const [first, ...rest] = [...fslTexts]
  for (const [folder, text] of rest) if (text !== first[1]) problems.push(`${folder}/LICENSE.md differs from ${first[0]}/LICENSE.md: the FSL text is the same, unchanged, everywhere`)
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
    .filter(file => !/(^|[\\/])node_modules[\\/]|\.test\.tsx?$/.test(file))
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
 * `<name>/internal/<path>`, a TypeScript file by its path without `.ts` (`@shadestack/core/internal/platform/context`).
 * Only in the package as published, and only when another package imports it so: the plugin SDK, made of core's files
 * (decision 0057). Never a name to rely on: the SDK's own entry points are the contract.
 */
export const INTERNAL_EXPORT = { './internal/*': './*.ts' }

/** A relative specifier for `to` seen from the file at `from` (both paths in the package), written as `ending` asks. */
function relativeSpecifier(from, to, ending) {
  let path = posix(relative(dirname(from), to))
  if (ending && path.endsWith(ending)) path = path.slice(0, -ending.length)
  return path.startsWith('.') ? path : `./${path}`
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
  const foreign = (file) => {
    const owner = publishedOwner(file, workspace, repo)
    return owner !== null && owner.manifest.name !== manifest.name
  }
  const { files: reached, bare } = closureOf([...entryTargets(manifest).map(target => join(dir, target)), ...provide], repo, foreign)
  // Its changelog and readme go with it.
  const files = [...reached, ...['CHANGELOG.md', 'README.md'].map(name => join(dir, name)).filter(file => existsSync(file) && !reached.includes(file))]
  // Its own files where they are in its folder; a file from outside it (of no published package) at its repository path.
  const stagedPath = new Map(files.map(file => [file, posix(relative(file.startsWith(dir + sep) ? dir : repo, file))]))
  const own = new Set(files.filter(file => file.startsWith(dir + sep)).map(file => stagedPath.get(file)))
  for (const file of files) {
    if (!file.startsWith(dir + sep) && own.has(stagedPath.get(file))) problems.push(`${manifest.name}: ${posix(relative(repo, file))} would be staged at ${stagedPath.get(file)}, which the package has already`)
  }
  const versions = new Map(workspace.map(each => [each.manifest.name, each.manifest.version]))

  // The imports to rewrite: into another published package (through it), and between files whose places differ.
  const imports = []
  const staged = files.map((file) => {
    const to = stagedPath.get(file)
    const rewrites = []
    if (/\.(ts|tsx|mts|js|mjs|vue|astro|svelte|css)$/.test(file)) {
      const { specifiers, assets } = referencesOf(file, readFileSync(file, 'utf8'))
      for (const specifier of new Set([...specifiers.filter(each => each.startsWith('.')), ...assets])) {
        const base = resolve(dirname(file), specifier)
        const target = resolveRelative(file, specifier) ?? (existsSync(base) ? base : null)
        if (!target) continue
        // What resolving added to the specifier (`.ts`, `/index.ts`), so the new one is written the same way.
        const ending = target.startsWith(base) ? target.slice(base.length) : ''
        let replacement
        if (foreign(target)) {
          const owner = publishedOwner(target, workspace, repo)
          const path = posix(relative(owner.dir, target))
          const exported = exportedAs(owner.manifest.exports, path)
          const subpath = exported ?? (/\.ts$/.test(path) && !/\.d\.ts$/.test(path) ? `./internal/${path.slice(0, -3)}` : null)
          if (!subpath) {
            problems.push(`${posix(relative(repo, file))} imports ${specifier}, a file of ${owner.manifest.name} that its exports don't give: export it there`)
            continue
          }
          replacement = `${owner.manifest.name}${subpath.slice(1)}`
          imports.push({ specifier: replacement, provider: owner.manifest.name, file: target, internal: !exported })
        } else if (stagedPath.has(target) && file.startsWith(dir + sep) !== target.startsWith(dir + sep)) {
          // Between its own files and the ones copied in: their places relative to each other change.
          replacement = relativeSpecifier(to, stagedPath.get(target), ending)
        } else {
          continue
        }
        if (replacement !== specifier) rewrites.push([specifier, replacement])
      }
    }
    return { from: file, to, ...(rewrites.length ? { rewrites } : {}) }
  })

  const dependencies = {}
  const peerDependencies = {}
  const peerDependenciesMeta = {}
  for (const [name, importers] of [...bare].sort(([a], [b]) => a < b ? -1 : 1)) {
    if (name === manifest.name) continue
    for (const importer of importers) {
      // The package that gives it, as Node finds it in the workspace: the importer's own, else one whose folder holds
      // that one (the plugin SDK, inside core's folder, uses core's drizzle-orm).
      const owners = ownersOf(importer, repo)
      const owner = owners.find(each => each.dependencies?.[name] || each.peerDependencies?.[name]) ?? owners[0]
      const pick = spec => spec?.startsWith('workspace:') ? versions.get(name) : spec
      if (owner.dependencies?.[name]) {
        dependencies[name] = pick(owner.dependencies[name])
        break
      }
      if (owner.peerDependencies?.[name]) {
        peerDependencies[name] = owner.peerDependencies[name]
        if (owner.peerDependenciesMeta?.[name]?.optional) peerDependenciesMeta[name] = { optional: true }
        break
      }
      problems.push(`${posix(relative(repo, importer))} imports ${name}, which ${owner.name} does not depend on (only a devDependency, or none)`)
    }
  }
  // A package whose files it imports, at its exact version: they are released together.
  for (const { provider } of imports) dependencies[provider] = versions.get(provider)
  for (const name of Object.keys(dependencies)) delete peerDependencies[name]
  const packageJson = {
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
  if (!manifest.license) problems.push(`${manifest.name}: its package.json has no license`)
  if (manifest.version !== version) problems.push(`${manifest.name} is ${manifest.version}; SHADE is ${version}, and its packages move with it`)
  for (const [name, spec] of Object.entries({ ...dependencies, ...peerDependencies })) {
    if (!spec || String(spec).startsWith('workspace:')) problems.push(`${manifest.name}: no version for ${name}`)
    const workspacePackage = workspace.find(each => each.manifest.name === name)
    if (workspacePackage && !workspacePackage.manifest.publishConfig) problems.push(`${manifest.name} depends on ${name}, which is not published (no publishConfig)`)
  }
  const copied = files.filter(file => !file.startsWith(dir + sep)).map(file => posix(relative(repo, file)))
  return { packageJson, files: staged, imports, copied, problems }
}

/**
 * The plans of every package to publish: each staged as its folder, then each package that another one imports files
 * of through `INTERNAL_EXPORT` staged again with those files (core, for the plugin SDK).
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
 * file of another published workspace package in it (the SDK holding core's files, decision 0057), a package it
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

/**
 * Runs pnpm: the one running this script (`pnpm release:packages`; a script it runs with Node, or its own executable),
 * else the one on the path.
 */
function pnpm(args, cwd) {
  const execPath = process.env.npm_execpath
  if (execPath && /pnpm/i.test(execPath)) {
    return /\.[cm]?js$/.test(execPath) ? run(process.execPath, [execPath, ...args], cwd) : run(execPath, args, cwd)
  }
  return run('pnpm', args, cwd, process.platform === 'win32')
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

/** Stages, packs and checks every package to publish; publishes them unless it is a dry run. Returns what it did. */
export function releasePackages({ dryRun = true, registry, repo = root, log = console.info } = {}) {
  if (!dryRun) {
    if (!registry) throw new Error('Publishing needs the registry: --registry <https URL> or SHADE_REGISTRY_URL (decision 0046)')
    if (!/^https:\/\//.test(registry)) throw new Error(`The registry must be an https:// address, not ${registry}`)
  }
  const version = shadeVersion(repo)
  const workspace = workspacePackages(repo)
  const releasing = workspace.filter(each => each.manifest.publishConfig)
  const work = mkdtempSync(join(tmpdir(), 'shade-release-'))
  const results = []
  const problems = []
  try {
    problems.push(...licenceProblems(repo))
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
      // Its own licence (decision 0073): the package's LICENSE.md, else the repository's (core's).
      const licenceFile = licenceFileOf(each.folder, repo)
      if (licenceFile) copyFileSync(licenceFile, join(stage, 'LICENSE.md'))
      writeFileSync(join(stage, 'package.json'), `${JSON.stringify(plan.packageJson, null, 2)}\n`)
      problems.push(...stagedProblems(stage, plan.packageJson))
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
      problems.push(...packedProblems(plan, listed, plans, workspace, version, repo))
      const packed = tarballEntries(join(out, tarball))
      const packedLicence = { field: JSON.parse(packed.get('package/package.json') ?? '{}').license ?? null, file: packed.has('package/LICENSE.md') ? licenceOfText(packed.get('package/LICENSE.md')) : null }
      const expectedLicence = licenceFor(each.folder)
      if (packedLicence.field !== expectedLicence || packedLicence.file !== expectedLicence) problems.push(`${each.manifest.name}: packed with license ${packedLicence.field} and LICENSE.md ${packedLicence.file ?? 'missing or unknown'}, not ${expectedLicence} (decision 0073)`)
      const through = [...new Set(plan.imports.map(entry => entry.provider))]
      results.push({ name: each.manifest.name, version: plan.packageJson.version, licence: packedLicence, files: listed.length, paths: listed, copied: plan.copied, through, tarball: join(out, tarball), dependencies: plan.packageJson.dependencies })
      log(`${each.manifest.name}@${plan.packageJson.version}: ${listed.length} files, ${Object.keys(plan.packageJson.dependencies).length} dependencies${through.length ? `, imports ${new Set(plan.imports.map(entry => entry.file)).size} files of ${through.join(', ')} through ${through.length > 1 ? 'them' : 'it'}` : ''}${plan.copied.length ? `, ${plan.copied.length} repository files copied in (${plan.copied.join(', ')})` : ''}`)
    }
    if (problems.length) throw new Error(`Not ready to publish:\n- ${problems.join('\n- ')}`)
    if (dryRun) log(`Dry run: ${results.length} packages packed and checked, nothing published${registry ? ` (registry ${registry})` : ''}.`)
    else {
      for (const result of results) {
        pnpm(['publish', result.tarball, '--registry', registry, '--no-git-checks'], repo)
        log(`Published ${result.name}@${result.version} to ${registry}`)
      }
    }
    return results
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/**
 * The options of `pnpm release:packages` from its arguments: a dry run unless `--publish` is given (never only because
 * a registry is configured); the registry from `--registry`, else SHADE_REGISTRY_URL. Throws on an argument it does
 * not know, and on `--publish` with `--dry-run`.
 */
export function releaseOptions(args, env = process.env) {
  const known = new Set(['--dry-run', '--publish', '--registry'])
  for (let i = 0; i < args.length; i++) {
    if (!known.has(args[i])) throw new Error(`Unknown argument ${args[i]}: use [--dry-run] or --publish --registry <https URL>`)
    if (args[i] === '--registry') i++
  }
  const publish = args.includes('--publish')
  if (publish && args.includes('--dry-run')) throw new Error('Give --publish or --dry-run, not both')
  const at = args.indexOf('--registry')
  const registry = at >= 0 ? args[at + 1] : env.SHADE_REGISTRY_URL || undefined
  return { dryRun: !publish, registry }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    releasePackages(releaseOptions(process.argv.slice(2)))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
