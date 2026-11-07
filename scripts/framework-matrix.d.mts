/** An adapter, its folder and its framework's packages (the first decides the version). */
export interface FrameworkLine { adapter: string, folder: string, packages: string[] }
export const FRAMEWORKS: Record<'next' | 'nuxt' | 'sveltekit', FrameworkLine>
export type Framework = keyof typeof FRAMEWORKS
/** The browser tests that render each framework's page from the adapters' folders. */
export const E2E_SPECS: string[]
/** A package's registry document: its versions with their manifests, and when each was published. */
export interface RegistryDocument { versions?: Record<string, { deprecated?: string }>, time?: Record<string, string> }
/** The line from its argument: `current`, `next` or an exact version. */
export function lineOf(argument?: string): string
/** pnpm-workspace.yaml's `minimumReleaseAge`, in minutes. */
export function minimumReleaseAge(repo?: string): number
/** The newest version of the next major, not deprecated, published at least `ageMinutes` before `now`; or null. */
export function nextMajorVersion(document: RegistryDocument, current: string, now?: Date, ageMinutes?: number): string | null
/** The version of a framework's first package installed in the adapter's folder. */
export function installedVersion(framework: Framework, repo?: string): string
export interface LineOptions { repo?: string, now?: Date, fetchDocument?: (name: string) => Promise<RegistryDocument> }
/** The version a line installs, or null for `current` and for `next` without a next major. */
export function versionOfLine(framework: Framework, line: string, options?: LineOptions): Promise<string | null>
/** The lines to run: every adapter's current line, and its next one where there is a next major. */
export function matrix(options?: LineOptions): Promise<{ framework: Framework, line: 'current' | 'next', version?: string }[]>
/** pnpm's commands for a line. */
export function commandsOf(framework: Framework, version: string | null, options?: { e2e?: boolean }): string[][]
