/** The changelog page, inside a shade-docs checkout. */
export const DOCS_CHANGELOG: string
/** The experimental parts page, inside a shade-docs checkout. */
export const DOCS_EXPERIMENTAL: string
/** The advisory list shipped for plugin approvals. */
export const SHIPPED_ADVISORIES: string
/** How old the shipped advisory list may be on the day of a release. */
export const ADVISORY_LIST_DAYS: number
/** The file of licences reviewed by a person. */
export const LICENCE_REVIEW: string
/** The packages whose production dependencies' licences are checked. */
export const SHIPPED_PACKAGES: string[]
/** The licences allowed without a review. */
export const ALLOWED_LICENCES: Set<string>
/** What stops the release train: a published package off the train's version, or its changelog without the section. */
export function trainProblems(workspace: { folder: string, manifest: Record<string, unknown> }[], version: string, repo?: string): string[]
/** What stops a version from being released: not a version, another tag, no dated release in the SDK contract. */
export function versionProblems(input: { version: string, tag?: string, contract: unknown }): string[]
/** What the changelog misses for a version: its section, dated, with the check of Better Auth's advisories. */
export function changelogProblems(version: string, changelog: string): string[]
/** What the experimental parts page gets wrong against the SDK contract. */
export function experimentalProblems(contract: { entries?: Record<string, Record<string, { experimental?: true, removed?: string }>> }, page: string): string[]
/** The shipped advisory list's date, from its source. */
export function advisoryListDate(source: string): string | null
/** What is wrong with the shipped advisory list's date on `today`. */
export function advisoryListProblems(asOf: string | null, today: string, days?: number): string[]
/** Whether an SPDX expression is allowed. */
export function licenceAllowed(expression: string, allowed?: Set<string>): boolean
export interface LicenceRow { name: string, version: string, licence: string }
/** The licence list as rows, and the rows neither allowed nor reviewed. */
export function judgeLicences(listed: Record<string, { name: string, versions?: string[], version?: string }[]>, reviewed?: Record<string, { licence?: string, reason?: string }>): { rows: LicenceRow[], failing: LicenceRow[] }
/** The folder whose node_modules holds the install. */
export function installRoot(repo?: string): string
export interface GateContext { repo: string, version: string, tag?: string, docs: string | null, image?: string, out: string, today: string }
export interface GateResult { status: 'passed' | 'failed' | 'not run', lines: string[] }
export interface Gate { name: string, checks: string, needs: string[], run: (ctx: GateContext) => GateResult }
/** The gates, in the order they run. */
export const GATES: Gate[]
/** The gates to run from --only and --skip. */
export function chooseGates(only?: string, skip?: string, gates?: Gate[]): { gate: Gate, run: boolean }[]
/** Runs the chosen gates, every one also after a failure. */
export function runGates(chosen: { gate: Gate, run: boolean }[], ctx: GateContext, log?: (line: string) => void): ({ name: string, checks: string, status: GateResult['status'] | 'skipped', lines: string[] })[]
/** The report of a run, and whether every gate that ran passed. */
export function report(results: { name: string, checks: string, status: string, lines: string[] }[], version: string): { text: string, ok: boolean }
