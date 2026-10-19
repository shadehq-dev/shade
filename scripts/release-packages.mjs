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
// Each package is staged first, with exactly the files its entry points reach (followed through their imports), so
// nothing of the repository that it does not use goes out, and nothing it uses is left behind:
// - a package whose files stay in its folder is staged as it is (`packages/client`, `shade`);
// - one whose files reach outside its folder (the plugin SDK, which is made of core's files) is staged as a mirror
//   of the repository's folders it uses, with its `exports` and `bin` pointing into it, so every relative import
//   still resolves;
// - its dependencies are what those files import, at the versions their own package.json gives (`workspace:` →
//   that package's version);
// - then it is packed with pnpm, and the tarball is checked: the version is SHADE's, no `workspace:` is left, every
//   relative import resolves inside the package and every other import is a dependency, a peer, Node's own or the
//   framework's (`astro:`, `$app/`, `#imports`).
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

/** The workspace's packages: folder, manifest. */
export function workspacePackages(repo = root) {
  return packageFolders(repo).filter(folder => existsSync(join(repo, folder, 'package.json')))
    .map(folder => ({ folder, manifest: readJson(join(repo, folder, 'package.json')) }))
}

/** The package that owns a file: the nearest package.json above it, within the repository. */
function ownerOf(file, repo) {
  let dir = dirname(file)
  while (dir.startsWith(repo)) {
    if (existsSync(join(dir, 'package.json'))) return { dir, manifest: readJson(join(dir, 'package.json')) }
    const up = dirname(dir)
    if (up === dir) break
    dir = up
  }
  throw new Error(`No package.json above ${file}`)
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
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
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
 * each (whose package.json gives its version). Throws for a relative import that names no file.
 */
export function closureOf(entries, repo = root) {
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
        queue.push(target)
      } else if (!isBuiltin(specifier) && !isFrameworkModule(specifier)) {
        const name = packageName(specifier)
        if (!bare.has(name)) bare.set(name, new Set())
        bare.get(name).add(file)
      }
    }
    for (const asset of assets) {
      const target = resolve(dirname(file), asset)
      if (!existsSync(target) || dirname(file).startsWith(target)) continue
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

/** An exports or bin value with each path moved under `prefix`. */
function remap(value, prefix) {
  if (!prefix) return value
  if (typeof value === 'string') return `./${prefix}/${value.replace(/^\.\//, '')}`
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, remap(each, prefix)]))
}

/**
 * The package as it is published: its staging folder's files (repository path → path in the package), and its
 * package.json, with real versions for what it imports.
 */
export function stagePlan({ folder, manifest }, workspace, version, registry, repo = root) {
  const dir = join(repo, folder)
  const { files: reached, bare } = closureOf(entryTargets(manifest).map(target => join(dir, target)), repo)
  // Its changelog and readme go with it.
  const files = [...reached, ...['CHANGELOG.md', 'README.md'].map(name => join(dir, name)).filter(file => existsSync(file) && !reached.includes(file))]
  const escapes = files.some(file => !file.startsWith(dir + sep))
  // A package that reaches outside its folder is a mirror of the repository's folders it uses.
  const base = escapes ? repo : dir
  const prefix = escapes ? posix(relative(repo, dir)) : ''
  const versions = new Map(workspace.map(each => [each.manifest.name, each.manifest.version]))
  const dependencies = {}
  const peerDependencies = {}
  const peerDependenciesMeta = {}
  const problems = []
  for (const [name, importers] of [...bare].sort(([a], [b]) => a < b ? -1 : 1)) {
    if (name === manifest.name) continue
    for (const importer of importers) {
      const owner = ownerOf(importer, repo).manifest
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
  for (const name of Object.keys(dependencies)) delete peerDependencies[name]
  const packageJson = {
    name: manifest.name,
    version: manifest.version,
    license: manifest.license ?? 'FSL-1.1-ALv2',
    type: manifest.type ?? 'module',
    ...(manifest.description ? { description: manifest.description } : {}),
    exports: remap(manifest.exports ?? {}, prefix),
    ...(manifest.bin ? { bin: remap(manifest.bin, prefix) } : {}),
    dependencies,
    ...(Object.keys(peerDependencies).length ? { peerDependencies } : {}),
    ...(Object.keys(peerDependenciesMeta).length ? { peerDependenciesMeta } : {}),
    publishConfig: { ...manifest.publishConfig, ...(registry ? { registry } : {}) }
  }
  if (manifest.version !== version) problems.push(`${manifest.name} is ${manifest.version}; SHADE is ${version}, and its packages move with it`)
  for (const [name, spec] of Object.entries({ ...dependencies, ...peerDependencies })) {
    if (!spec || String(spec).startsWith('workspace:')) problems.push(`${manifest.name}: no version for ${name}`)
    const workspacePackage = workspace.find(each => each.manifest.name === name)
    if (workspacePackage && !workspacePackage.manifest.publishConfig) problems.push(`${manifest.name} depends on ${name}, which is not published (no publishConfig)`)
  }
  return { packageJson, files: files.map(file => ({ from: file, to: posix(relative(base, file)) })), mirror: escapes, problems }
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

/** The paths in a gzipped tarball, read with Node alone (each file's 512-byte header: name, size, type, prefix). */
export function tarballPaths(file) {
  const data = gunzipSync(readFileSync(file))
  const paths = []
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
    if (type === '0' || type === '') paths.push(prefix ? `${prefix}/${name}` : name)
    at += 512 + Math.ceil(size / 512) * 512
  }
  return paths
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
    for (const each of releasing) {
      const plan = stagePlan(each, workspace, version, registry, repo)
      problems.push(...plan.problems)
      const stage = join(work, 'stage', each.manifest.name.replace('/', '__'))
      for (const { from, to } of plan.files) {
        mkdirSync(dirname(join(stage, to)), { recursive: true })
        copyFileSync(from, join(stage, to))
      }
      if (existsSync(join(repo, 'LICENSE.md'))) copyFileSync(join(repo, 'LICENSE.md'), join(stage, 'LICENSE.md'))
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
      results.push({ name: each.manifest.name, version: plan.packageJson.version, files: listed.length, mirror: plan.mirror, tarball: join(out, tarball), dependencies: Object.keys(plan.packageJson.dependencies) })
      log(`${each.manifest.name}@${plan.packageJson.version}: ${listed.length} files${plan.mirror ? ' (a mirror of the repository folders it uses)' : ''}, ${Object.keys(plan.packageJson.dependencies).length} dependencies`)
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
