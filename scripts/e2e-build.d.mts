/** Types of e2e-build.mjs (building the admin and the API for the browser tests only when needed). */
export type BuildName = 'admin' | 'api'
/** The files build `name` may read, from the checkout's root, sorted. */
export function buildInputs(checkout: string, name: BuildName): string[]
/** Where this machine keeps builds for every checkout, by build and input hash. */
export const CACHE: string
/** The variables of `env` a build reads, as `NAME=value`, sorted. */
export function buildEnv(env?: Record<string, string | undefined>): string[]
/** A hash of what build `name` may read: files, installed packages, environment variables, Node's version and platform. */
export function inputHash(checkout: string, name: BuildName, env?: Record<string, string | undefined>): string
/** Whether build `name` must run, and why. */
export function buildState(checkout: string, name: BuildName): { build: boolean, reason: string }
/** Records build `name`'s output, with the hash of its inputs (taken now unless given). */
export function recordBuild(checkout: string, name: BuildName, inputs?: string): void
/** Copies build `name` from the cache when it holds one built from `inputs`, and records it: whether it did. */
export function restoreBuild(checkout: string, name: BuildName, inputs: string, cache?: string): boolean
/** Keeps build `name`, built from `inputs`, in the cache for other checkouts, keeping only the ones used last. */
export function saveBuild(checkout: string, name: BuildName, inputs: string, cache?: string): void
/** Builds the admin, then the API, each when needed, copying a build from the cache when it holds one. */
export function buildForE2e(checkout?: string, options?: { cache?: string, run?: (name: BuildName) => { status: number | null, error?: Error } }): void
