import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { builtinModules } from 'node:module'
import { createHash } from 'node:crypto'
import { build, type Plugin } from 'esbuild'
// Every feature's part of the manifest, so the checks and the capabilities below see them all.
import '../../exports/manifest-parts.ts'
import { signModuleFile } from '../../modules/packages/packages/server/signatures.ts'
import { dashFilesOf, dashPlacesOf } from '../../modules/packages/packages/shared/dash-parts.ts'
import { MAX_CHANGELOG_NOTES, MAX_CHANGELOG_VERSIONS, type ModuleChangelogEntry } from '../../modules/packages/packages/shared/changelog.ts'
import { ModulePackageFile, type ModulePackageFileRef } from '../../modules/packages/packages/shared/packages.ts'
import { capabilitiesBeyond, derivedCapabilities, missingCapabilityMessages, resolveCapabilities } from '../../kernel/modules/capabilities/index.ts'
import type { ShadeModule } from '../../kernel/modules/define.ts'
import { requiredModules } from '../../kernel/modules/requires.ts'
import { folderProblems, validateModule } from '../../kernel/modules/loader.ts'
import { SHADE_VERSION } from '../../kernel/version.ts'
import { compileDashPages, topBarProblems } from './dash.ts'
import { deprecatedHostNamesIn, deprecatedUses, deprecationWarning, deprecationWarningsOf, experimentalNoticeOf, SDK_CONTRACT, type SdkContract } from '../contract.ts'

/*
 * Packaging a module (decision 0011, roadmap 15.1): a directory an instance installs, `<name>-<version>.shade-module/`
 * (manifest.json + files/), wrapped as one transport file for the dashboard upload (packageTransportName).
 * Its `files` mirror the module's folder, so installing is unpacking them: `module.mjs` (the manifest and server code,
 * bundled into one ES module), the migrations, the admin pages compiled for the admin to load at runtime
 * (`dash-dist/`, tools/dash.ts: its pages, and its dashboard widgets, entry panels and settings sections, decision 0012)
 * with the admin texts, and the site and shared parts as sources, which the site build
 * compiles with the site (roadmap 15.3). Next to them, `capabilities`: its capabilities declaration resolved, what
 * the consent screen is generated from (decision 0011), `uses`: what its own actor may do, `dashPlaces`: where it
 * shows in the admin besides its pages, for information there (decision 0012), and `bundled`: the packages bundled
 * into module.mjs, for the approval flow's advisory check (decision 0011). Signed like the files of decision 0011:
 * Ed25519 over the canonical JSON without its signature.
 */

/** A package as `ModulePackageFile` (packages/shared/packages.ts) describes it. */
export type ModulePackage = ModulePackageFile

/**
 * What `buildModulePackage` produces: the signed manifest (format 3, files by content hash) and each file's bytes,
 * keyed by path. The CLI writes the manifest as `manifest.json` and each file under `files/<hash>`; the server stores
 * the bytes in `module_files` and the manifest in `module_packages`.
 */
export interface BuiltModulePackage {
  manifest: ModulePackageFile
  /** Path inside the module's folder → the file's bytes. */
  files: Map<string, Buffer>
}

/**
 * Left out of the bundle: the modules the instance shares (SHARED_MODULES), and any other module of those libraries,
 * so a module never bundles a second copy of them (installing then refuses an import the instance doesn't share).
 */
const EXTERNAL = ['@shadestack/module-sdk/*', 'zod', 'zod/*', 'drizzle-orm', 'drizzle-orm/*']

/**
 * Node's own modules stay out of the bundle by their `node:` name, the only form installing takes beside the shared
 * modules: a bundled package that imports one by its bare name (`module`, `fs`) gets the `node:` name instead.
 */
const BARE_BUILTIN = new RegExp(`^(?:${builtinModules.filter(name => !name.startsWith('node:')).map(name => name.replace(/[/.]/g, '\\$&')).join('|')})$`)
const nodeNames: Plugin = {
  name: 'node-names',
  setup(build) {
    build.onResolve({ filter: BARE_BUILTIN }, args => ({ path: `node:${args.path}`, external: true }))
  }
}

/** Never packaged: tests, dependencies and local data. */
const SKIPPED = /(^|\/)(node_modules|\.data)(\/|$)|\.test\.tsx?$/

/** Every file under `folder`, as paths relative to `root` with forward slashes. */
function filesUnder(root: string, folder: string): string[] {
  const dir = join(root, folder)
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map(path => relative(root, join(dir, path)).split(sep).join('/'))
    .filter(path => !SKIPPED.test(path) && statSync(join(root, path)).isFile())
    .sort()
}

/**
 * The module's own source files the server bundle was made of (not its dependencies) that read `process.env`. A
 * module's secrets are settings (`settings.secrets`): an admin fills them in on the Modules screen, and SHADE stores
 * them encrypted and hands them to the module's code (`getModuleSettings`). Environment variables are the instance's,
 * set by whoever runs it, never a module's.
 */
function environmentReaders(dir: string, inputs: readonly string[]): string[] {
  return inputs
    .map(input => resolve(input))
    .filter(path => path.startsWith(dir + sep) && !path.includes(`${sep}node_modules${sep}`))
    .filter(path => /\bprocess\s*\.\s*env\b|\bprocess\s*\[\s*['"]env['"]\s*\]/.test(readFileSync(path, 'utf8')))
    .map(path => relative(dir, path).split(sep).join('/'))
}

/** Node's modules that open connections themselves, and `undici`: past `moduleFetch`'s rules. */
const NETWORK_MODULE = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'`]((?:node:)?(?:http|https|http2|net|tls|dgram)|undici)(?:\/[^"'`]*)?["'`]/g
/** Calls of the global `fetch`, not a method of that name (`client.fetch`). */
const GLOBAL_FETCH = /(?:(?<![\w$.])|\bglobalThis\s*\.\s*)fetch\s*\(/

/**
 * The module's own source files the server bundle was made of (not its dependencies) that call out past `moduleFetch`
 * (decision 0011 point 13): the global `fetch`, or Node's network modules (`node:https`, `node:net`…) and `undici`, as
 * `path: what`. A warning, not a refusal: a trusted module runs in SHADE's process and nothing can stop code that sets
 * out to call around `moduleFetch` (decision 0011 point 9); the build tells its author, and the approval checks tell an
 * admin.
 */
function directNetworkCalls(dir: string, inputs: readonly string[]): string[] {
  const found: string[] = []
  for (const path of inputs.map(input => resolve(input))) {
    if (!path.startsWith(dir + sep) || path.includes(`${sep}node_modules${sep}`) || !existsSync(path)) continue
    const text = readFileSync(path, 'utf8')
    const name = relative(dir, path).split(sep).join('/')
    const what = [...new Set([...text.matchAll(NETWORK_MODULE)].map(match => match[1]!))]
    if (GLOBAL_FETCH.test(text)) what.unshift('fetch')
    if (what.length) found.push(`${name}: ${what.join(', ')}`)
  }
  return found.sort()
}

/**
 * The SDK's entry points for tests only (decision 0009): `testing` makes what core alone makes on an instance (a
 * user route's context, `accountRouteContext`; a context made for any module, `moduleContext`) and seeds core's
 * tables; `test-database` points at SHADE's test server. A module's tests (`*.test.ts`) and browser tests (`e2e/`) use
 * them; the code it ships never does. This is a lint, for the imports as written (a name put together at run time
 * passes it); the API's module hooks refuse the import itself for a server package (apps/api/src/installed/package-imports.ts).
 */
const TEST_ENTRIES = ['@shadestack/module-sdk/testing', '@shadestack/module-sdk/test-database']
const TEST_ENTRY_IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'`](@shadestack\/module-sdk\/(?:testing|test-database))(?:\.[jt]s)?["'`]/

/**
 * The module's shipped files that import one of the SDK's test entries, as `path: entry`: the server bundle's own
 * inputs (`inputs`, esbuild's metafile, which names each import as written) and the sources shipped as they are
 * (`sources`: the site and shared parts, the admin's). Tests (`*.test.ts`) and `e2e/` are never shipped, so never
 * among them.
 */
function testEntryImports(dir: string, inputs: Record<string, { imports: readonly { path: string }[] }>, sources: Record<string, string>): string[] {
  const found = new Set<string>()
  for (const [input, { imports }] of Object.entries(inputs)) {
    const path = resolve(input)
    if (!path.startsWith(dir + sep) || path.includes(`${sep}node_modules${sep}`)) continue
    for (const entry of imports) {
      const named = TEST_ENTRIES.find(test => entry.path === test || entry.path.startsWith(`${test}.`))
      if (named) found.add(`${relative(dir, path).split(sep).join('/')}: ${named}`)
    }
  }
  for (const [path, text] of Object.entries(sources)) {
    const named = TEST_ENTRY_IMPORT.exec(text)?.[1]
    if (named) found.add(`${path}: ${named}`)
  }
  return [...found].sort()
}

/**
 * Builds the package from a module's folder (the one holding `module.ts`). Refuses a module that doesn't say which
 * SHADE versions it works with, one `validateModule` refuses (collections without their generated tables among
 * them), one whose own server code reads environment variables (`environmentReaders`), and one whose shipped code
 * imports the SDK's test entries (`testEntryImports`).
 */
interface BuildOptions {
  /**
   * Told each warning, such as a deprecated name of the SDK the module uses (decision 0012): the manifest's parts, the
   * SDK's names its server code imports, the admin host's names its screens use. The build goes on.
   */
  onWarning?: (message: string) => void
  /** Told each notice, such as the experimental manifest parts the module uses (decision 0012 point 6). */
  onNotice?: (message: string) => void
  /** The contract the warnings and notices come from; SHADE's own unless a test gives another. */
  contract?: SdkContract
  /**
   * The package is one the release job signs (the official catalogue): a call past `moduleFetch` refuses the build
   * instead of warning (decision 0019). Anyone else's package keeps the warning.
   */
  release?: boolean
}

/** The manifest of the module in `folder` (its `module.ts`, default export). */
export async function loadModuleManifest(folder: string): Promise<ShadeModule> {
  const entry = join(resolve(folder), 'module.ts')
  if (!existsSync(entry)) throw new Error(`No module.ts in ${resolve(folder)}`)
  const plugin = ((await import(pathToFileURL(entry).href)) as { default?: ShadeModule }).default
  if (!plugin?.name) throw new Error(`${entry} has no module as its default export (defineModule)`)
  return plugin
}

/**
 * A module's CHANGELOG.md as its package carries it (batch UP1): each `## <version>` heading and the text under it up to
 * the next `## ` heading, newest first as written, at most `MAX_CHANGELOG_VERSIONS` (the newest). A heading that is no
 * version (`## Unreleased`) is skipped. Notes longer than `MAX_CHANGELOG_NOTES` characters refuse the build.
 */
export function changelogFromMarkdown(markdown: string, plugin: string): ModuleChangelogEntry[] {
  const sections: { version: string, lines: string[] }[] = []
  let current: { version: string, lines: string[] } | null = null
  for (const line of markdown.split(/\r?\n/)) {
    const heading = /^##\s+(.+?)\s*$/.exec(line)
    if (heading) {
      const version = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:\s|$)/.exec(heading[1]!)
      current = version ? { version: version[1]!, lines: [] } : null
      if (current) sections.push(current)
      continue
    }
    current?.lines.push(line)
  }
  return sections.slice(0, MAX_CHANGELOG_VERSIONS).map(({ version, lines }) => {
    const notes = lines.join('\n').trim()
    if (notes.length > MAX_CHANGELOG_NOTES) throw new Error(`Module "${plugin}": CHANGELOG.md's notes for ${version} are longer than ${MAX_CHANGELOG_NOTES} characters. Keep each version's notes short; the install screen shows them.`)
    return { version, notes }
  })
}

export async function buildModulePackage(folder: string, options: BuildOptions = {}): Promise<BuiltModulePackage> {
  const dir = resolve(folder)
  const entry = join(dir, 'module.ts')
  const plugin = await loadModuleManifest(dir)
  if (!plugin.shade) throw new Error(`Module "${plugin.name}" must say which SHADE versions it works with (shade: '^${SHADE_VERSION}')`)
  validateModule(plugin)
  const fileProblems = folderProblems(plugin, dir)
  if (fileProblems.length) throw new Error(`Module "${plugin.name}": ${fileProblems.join('; ')}`)

  const bundled = await build({
    entryPoints: [entry],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    write: false,
    legalComments: 'none',
    metafile: true,
    external: [...EXTERNAL, 'node:*'],
    plugins: [nodeNames]
  })
  const readers = environmentReaders(dir, Object.keys(bundled.metafile.inputs))
  if (readers.length) {
    throw new Error(`Module "${plugin.name}" reads environment variables (${readers.join(', ')}). Declare its secrets as settings (settings.secrets): admins fill them in on the Modules screen and SHADE stores them encrypted; getModuleSettings(ctx, name) gives them to the module.`)
  }
  const files = new Map<string, Buffer>([['module.mjs', Buffer.from(bundled.outputFiles[0]!.text, 'utf8')], ...Object.entries(await compileDashPages(dir, plugin.name, dashFilesOf(plugin.dash))).map(([path, text]) => [path, Buffer.from(text, 'utf8')] as [string, Buffer])])
  for (const folder of [plugin.db?.migrationsFolder, plugin.dash?.locales, 'locales', 'site', 'shared']) {
    if (!folder) continue
    for (const path of filesUnder(dir, folder)) files.set(path, readFileSync(join(dir, path)))
  }
  const dashSources = Object.fromEntries([...new Set([...filesUnder(dir, 'dash'), ...dashFilesOf(plugin.dash)])]
    .filter(path => /\.(vue|ts|tsx|js|mjs)$/.test(path) && existsSync(join(dir, path)))
    .map(path => [path, readFileSync(join(dir, path), 'utf8')]))
  const shippedSources = Object.fromEntries([...files.entries()].filter(([path]) => /\.(vue|astro|ts|tsx|js|mjs|svelte)$/.test(path) && path !== 'module.mjs' && !path.startsWith('dash-dist/')).map(([path, content]) => [path, content.toString('utf8')]))
  const testImports = testEntryImports(dir, bundled.metafile.inputs, { ...shippedSources, ...dashSources })
  if (testImports.length) {
    throw new Error(`Module "${plugin.name}" imports the SDK's test entries outside its tests (${testImports.join(', ')}). The testing entry makes what only SHADE makes on an instance (a user route's context, a module's context); use it in *.test.ts files and e2e/ only.`)
  }
  const barProblems = topBarProblems(plugin.dash?.pages ?? [], dashSources)
  if (barProblems.length) {
    throw new Error(`Module "${plugin.name}"'s admin pages must start with the admin's top bar, <DashTopBar :title="…"> in the panel's header (its own buttons in the bar's right slot): ${barProblems.join('; ')}.`)
  }
  const moduleMjs = files.get('module.mjs')!.toString('utf8')
  for (const warning of buildWarnings(dir, plugin, moduleMjs, options.contract ?? SDK_CONTRACT)) options.onWarning?.(warning)
  const notice = experimentalNoticeOf(plugin, options.contract ?? SDK_CONTRACT)
  if (notice) options.onNotice?.(notice)
  const direct = directNetworkCalls(dir, Object.keys(bundled.metafile.inputs))
  if (direct.length) {
    const message = `Module "${plugin.name}" calls out past moduleFetch (${direct.join('; ')}). Use moduleFetch(ctx, url, init) from @shadestack/module-sdk/server: it keeps the calls to the hosts its network capability declares, over https, and out of the server's own network.`
    // A name that merely shadows the global `fetch` counts too: pass the request function under another name.
    if (options.release) throw new Error(`${message} A release build refuses these calls, because the release key signs the package for every instance.`)
    options.onWarning?.(`${message} An admin approving the package sees these calls too.`)
  }
  // What the instance will check on install, checked here first (paths inside the folder, module.mjs present).
  // What it may do, for the consent screen; signed with the rest, and checked again when it loads.
  const capabilities = declaredCapabilities(plugin)
  const uses = [...new Set<string>(plugin.uses ?? [])].sort()
  const dashPlaces = dashPlacesOf(plugin.dash)
  const requires = requiredModules(plugin)
  const bundledPackages = bundledPackagesOf(Object.keys(bundled.metafile.inputs))
  const changelogFile = join(dir, 'CHANGELOG.md')
  const changelog = existsSync(changelogFile) ? changelogFromMarkdown(readFileSync(changelogFile, 'utf8'), plugin.name) : []
  // Format 3: files by content hash. Each file's bytes go to `module_files`; the manifest names the hashes.
  const fileRefs: ModulePackageFileRef[] = [...files.entries()].map(([path, content]) => ({
    path,
    hash: createHash('sha256').update(content).digest('hex'),
    size: content.length,
    ...(isBinaryContent(content) ? { binary: true as const } : {})
  })).sort((a, b) => a.path.localeCompare(b.path))
  const manifest = ModulePackageFile.parse({ format: 3, name: plugin.name, version: plugin.version, shade: plugin.shade, description: plugin.description, ...(Object.keys(requires).length ? { requires } : {}), ...(plugin.contractAfter && Object.keys(plugin.contractAfter).length ? { contractAfter: { ...plugin.contractAfter } } : {}), capabilities, uses, dashPlaces, bundled: bundledPackages, ...(changelog.length ? { changelog } : {}), files: fileRefs })
  return { manifest, files }
}

/** Whether the bytes are not valid UTF-8 text: an image, font or other binary asset. */
function isBinaryContent(content: Buffer): boolean {
  const sample = content.subarray(0, 8192)
  if (sample.includes(0)) return true
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(sample)
    return false
  } catch {
    return true
  }
}

/**
 * The deprecated names a module uses (decision 0012), as warnings naming it: its manifest's parts and the SDK's names
 * its bundled server code imports (as the API warns when it loads the package), and the admin host's names its dash
 * folder and screens mention, which the compiled screens no longer show.
 */
function buildWarnings(dir: string, plugin: ShadeModule, code: string, contract: SdkContract): string[] {
  const sources = new Set([...filesUnder(dir, 'dash'), ...dashFilesOf(plugin.dash)].filter(path => /\.(vue|ts|js|mjs)$/.test(path)))
  const host: Record<string, string[]> = {}
  for (const path of sources) {
    const file = join(dir, path)
    if (!existsSync(file)) continue
    for (const [entry, names] of Object.entries(deprecatedHostNamesIn(readFileSync(file, 'utf8'), contract))) host[entry] = [...host[entry] ?? [], ...names]
  }
  return [...deprecationWarningsOf(plugin, code, contract), ...deprecatedUses(host, contract).map(use => deprecationWarning(plugin.name, use))]
}

/** The directory name a package is written under: `<name>-<version>.shade-module/` holding `manifest.json` and `files/`. */
export const packageDirName = (pkg: Pick<ModulePackage, 'name' | 'version'>) => `${pkg.name}-${pkg.version}.shade-module`

/** The transport file name: `<name>-<version>.shade-module.json`, a single file the dashboard uploads. */
export const packageTransportName = (pkg: Pick<ModulePackage, 'name' | 'version'>) => `${pkg.name}-${pkg.version}.shade-module.json`

/**
 * The transport format of a package: one JSON file holding the manifest and each file's bytes as base64, keyed by
 * path. The dashboard reads this and sends `{ file: manifest, files }` to the API; the console install and the
 * catalogue use the directory format instead. Signing covers the manifest either way.
 */
export interface ModulePackageTransport {
  manifest: ModulePackageFile
  /** Path inside the module's folder → the file's bytes as base64. */
  files: Record<string, string>
}

/** Converts a built package to its transport format, for the dashboard's single-file upload. */
export function transportOf(built: BuiltModulePackage): ModulePackageTransport {
  const files: Record<string, string> = {}
  for (const [path, content] of built.files) files[path] = content.toString('base64')
  return { manifest: built.manifest, files }
}

/** Reads a transport file back into a built package, verifying each file against its manifest hash. */
export function fromTransport(transport: ModulePackageTransport): BuiltModulePackage {
  const files = new Map<string, Buffer>()
  for (const ref of transport.manifest.files) {
    const base64 = transport.files[ref.path]
    // A zero-byte file's base64 is the empty string: present, not missing (esbuild emits empty shared chunks).
    if (base64 === undefined) throw new Error(`The transport file is missing ${ref.path}`)
    const content = Buffer.from(base64, 'base64')
    const hash = createHash('sha256').update(content).digest('hex')
    if (hash !== ref.hash) throw new Error(`The transport file's ${ref.path} does not match its signed hash`)
    files.set(ref.path, content)
  }
  return { manifest: transport.manifest, files }
}

/** Signs a package manifest with a private key (PEM) under the key's name; an earlier signature is replaced. */
export function signModulePackage(pkg: ModulePackage, privateKeyPem: string, keyName: string): ModulePackage {
  return signModuleFile(pkg, privateKeyPem, keyName)
}

/**
 * The module's capabilities declaration resolved (decision 0011), what the package carries. Refuses a manifest whose
 * parts need a capability or a line it doesn't declare, naming each ("its manifest needs the http capability for GET
 * /hello (public): add capabilities.http"); `shade-module capabilities` prints the declaration they need.
 */
function declaredCapabilities(plugin: ShadeModule): ReturnType<typeof resolveCapabilities> {
  const resolved = resolveCapabilities(plugin)
  const missing = missingCapabilityMessages(capabilitiesBeyond(derivedCapabilities(plugin), resolved))
  if (missing.length) throw new Error(`Module "${plugin.name}" does not declare what its manifest needs:\n- ${missing.join('\n- ')}`)
  return resolved
}

/**
 * What a manifest needs, as a `capabilities` declaration to paste into it: each capability its parts need, required,
 * with what it already declares kept as it is (`shade-module capabilities`).
 */
export function neededDeclaration(plugin: ShadeModule): Record<string, Record<string, unknown>> {
  const declared = (plugin.capabilities ?? {}) as Record<string, Record<string, unknown>>
  const needed: Record<string, Record<string, unknown>> = { ...declared }
  for (const name of Object.keys(derivedCapabilities(plugin))) needed[name] ??= {}
  return needed
}

/**
 * The packages esbuild bundled into module.mjs, `name@version`, from its inputs under `node_modules` (each package's
 * own package.json gives the version). For the approval flow's check against the advisory list (decision 0011).
 */
export function bundledPackagesOf(inputs: readonly string[]): string[] {
  const found = new Set<string>()
  for (const input of inputs) {
    const path = resolve(input).split(sep).join('/')
    const at = path.lastIndexOf('/node_modules/')
    if (at < 0) continue
    const rest = path.slice(at + '/node_modules/'.length).split('/')
    const name = rest[0]?.startsWith('@') ? `${rest[0]}/${rest[1]}` : rest[0]
    if (!name || name.startsWith('.')) continue
    const manifest = join(path.slice(0, at), 'node_modules', ...name.split('/'), 'package.json')
    let version = 'unknown'
    try {
      const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as { version?: unknown }
      if (typeof parsed.version === 'string') version = parsed.version
    } catch {
      // A package without a readable package.json is named all the same.
    }
    found.add(`${name}@${version}`)
  }
  return [...found].sort()
}
