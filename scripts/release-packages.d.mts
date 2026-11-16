/** A workspace package: its folder (relative to the repository) and its package.json. */
export interface WorkspacePackage {
  folder: string
  manifest: Record<string, unknown>
}
/** A file of another published package that a package imports through that package. */
export interface PackageImport {
  /** What the staged file imports: `<package>/<subpath>`. */
  specifier: string
  provider: string
  /** The file in the repository. */
  file: string
  /** True when the provider's exports don't give it, and it is reached by `INTERNAL_EXPORT`. */
  internal: boolean
}
/** A package as it is published, staged as its folder. */
export interface StagePlan {
  packageJson: Record<string, unknown>
  /** Repository path → path in the package, with the specifiers to rewrite in it (`[from, to]`). */
  files: { from: string, to: string, rewrites?: [string, string][] }[]
  /** The files of other published packages it imports through them, never copied. */
  imports: PackageImport[]
  /** The files of no published package copied in, by their repository path (a script the SDK uses). */
  copied: string[]
  problems: string[]
}
/** How a package gives files another package of the release imports and its exports don't. */
export const INTERNAL_EXPORT: Record<string, string>
/** npm's public registry, where the packages go unless `--registry` names another. */
export const NPM_REGISTRY: 'https://registry.npmjs.org/'
/** SHADE's version, from shade/kernel/version.ts. */
export function shadeVersion(repo?: string): string
/** Every package's licence (decision 0020): Apache-2.0. */
export const LICENCE: 'Apache-2.0'
/** Whether a text is the Apache License 2.0, by its title and version lines. */
export function isApacheLicence(text: string): boolean
/** The first line of SHADE's NOTICE. */
export const NOTICE_TITLE: 'SHADE'
/** Every workspace folder with a package.json, the root ('.') first. */
export function allPackageFolders(repo?: string): string[]
/** What is wrong with the repository's LICENSE and NOTICE and the packages' licence fields and files. */
export function licenceProblems(repo?: string): string[]
/** The workspace's packages (shade, the plugin SDK, packages/*). */
export function workspacePackages(repo?: string): WorkspacePackage[]
/** The modules code imports, read from its syntax tree. */
export function importedModules(code: string): string[]
/** What a file refers to: modules and CSS it imports, files and folders it reads beside itself. */
export function referencesOf(file: string, text: string): { specifiers: string[], assets: string[] }
/** The files entry points reach, and the modules they import from outside with their importers; `stop` files left out. */
export function closureOf(entries: string[], repo?: string, stop?: (file: string) => boolean): { files: string[], bare: Map<string, Set<string>> }
/** The subpath a package's exports give one of its files by, or null. */
export function exportedAs(exports: unknown, path: string): string | null
/** The file a package's exports give for a subpath, or null. */
export function exportTarget(exports: unknown, subpath: string): string | null
/** How a package is staged to publish; `provide`: its files another package imports through `INTERNAL_EXPORT`. */
export function stagePlan(pkg: WorkspacePackage, workspace: WorkspacePackage[], version: string, registry: string | undefined, repo?: string, provide?: string[]): StagePlan
/** The plans of every package to publish, each provider staged with what the others import of it. */
export function stagePlans(releasing: WorkspacePackage[], workspace: WorkspacePackage[], version: string, registry: string | undefined, repo?: string): Map<string, StagePlan>
/** The problems with a staged package's files. */
export function stagedProblems(stage: string, packageJson: Record<string, unknown>): string[]
/** The problems with a package as packed: another published package's files in it, its imports through them. */
export function packedProblems(plan: StagePlan, listed: string[], plans: Map<string, StagePlan>, workspace: WorkspacePackage[], version: string, repo?: string): string[]
/** The paths in a gzipped tarball. */
export function tarballPaths(file: string): string[]
/** The files in a gzipped tarball: path → text. */
export function tarballEntries(file: string): Map<string, string>
/** The licence a packed package carries: its `license` field, its LICENSE and whether it has SHADE's NOTICE. */
export function tarballLicence(packed: Map<string, string>): { field: string | null, file: 'Apache-2.0' | null, notice: boolean }
/** What is wrong with a packed package's files: a licence other than SHADE's, LICENSE or NOTICE missing, TypeScript source. */
export function tarballProblems(name: string, packed: Map<string, string>): string[]
/** Stages, packs and checks every package to publish; publishes them unless it is a dry run. */
export function releasePackages(options?: { dryRun?: boolean, registry?: string, repo?: string, adapters?: readonly string[], log?: (message: string) => void, contracts?: boolean }): { name: string, version: string, licence: { field: string | null, file: 'Apache-2.0' | null, notice: boolean }, files: number, paths: string[], copied: string[], through: string[], tarball: string, dependencies: Record<string, string> }[]
export function releaseOptions(args: readonly string[]): { dryRun: boolean, registry: string, adapters: string[] }
/** Whether a package has a version line of its own (a framework adapter: `versioning: 'own'`), not SHADE's. */
export function ownVersionLine(manifest: Record<string, unknown>): boolean
/** What is wrong with an adapter's version, its peers on SHADE's packages and its changelog. */
export function adapterProblems(pkg: WorkspacePackage, workspace: WorkspacePackage[], version: string, repo?: string): string[]
/** The packages a release publishes: SHADE's, or only the adapters named. */
export function publishSelection(manifests: Record<string, unknown>[], adapters?: readonly string[]): string[]
/** What stops a release in the contracts: the API snapshot against the routes; after a release, both contracts against its tag's. */
export function releaseContractProblems(repo?: string, options?: { show?: (repo: string, ref: string, path: string) => string | null, checkApi?: (repo: string) => string | null }): string[]
