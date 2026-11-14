/** Types of e2e-build.mjs (building the admin and the API for the browser tests only when needed). */
export type BuildName = 'admin' | 'api'
/** The files build `name` may read, from the checkout's root, sorted. */
export function buildInputs(checkout: string, name: BuildName): string[]
/** A hash of what build `name` may read. */
export function inputHash(checkout: string, name: BuildName): string
/** Whether build `name` must run, and why. */
export function buildState(checkout: string, name: BuildName): { build: boolean, reason: string }
/** Records build `name`'s output, with the hash of its inputs (taken now unless given). */
export function recordBuild(checkout: string, name: BuildName, inputs?: string): void
/** Builds the admin, then the API, each when needed. */
export function buildForE2e(checkout?: string): void
