/** A workspace package: its folder (relative to the repository) and its package.json. */
export interface WorkspacePackage {
  folder: string
  manifest: Record<string, unknown>
}
/** A package as it is published: its files (repository path → path in the package) and its package.json. */
export interface StagePlan {
  packageJson: Record<string, unknown>
  files: { from: string, to: string }[]
  /** True when it reaches outside its folder and is staged as a mirror of the repository's folders it uses. */
  mirror: boolean
  problems: string[]
}
/** SHADE's version, from shade/platform/version.ts. */
export function shadeVersion(repo?: string): string
/** The workspace's packages (shade, the plugin SDK, packages/*). */
export function workspacePackages(repo?: string): WorkspacePackage[]
/** The modules code imports, read from its syntax tree. */
export function importedModules(code: string): string[]
/** What a file refers to: modules and CSS it imports, files and folders it reads beside itself. */
export function referencesOf(file: string, text: string): { specifiers: string[], assets: string[] }
/** The files entry points reach, and the modules they import from outside with their importers. */
export function closureOf(entries: string[], repo?: string): { files: string[], bare: Map<string, Set<string>> }
/** How a package is staged to publish. */
export function stagePlan(pkg: WorkspacePackage, workspace: WorkspacePackage[], version: string, registry: string | undefined, repo?: string): StagePlan
/** The problems with a staged package's files. */
export function stagedProblems(stage: string, packageJson: Record<string, unknown>): string[]
/** The paths in a gzipped tarball. */
export function tarballPaths(file: string): string[]
/** Stages, packs and checks every package to publish; publishes them unless it is a dry run. */
export function releasePackages(options?: { dryRun?: boolean, registry?: string, repo?: string, log?: (message: string) => void }): { name: string, version: string, files: number, mirror: boolean, tarball: string, dependencies: string[] }[]
export function releaseOptions(args: readonly string[], env?: Record<string, string | undefined>): { dryRun: boolean, registry: string | undefined }
