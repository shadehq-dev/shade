/** The specs of a core feature, where their names don't say it. */
export const FEATURE_SPECS: Record<string, string[]>
/** The API's controllers named after a spec or a feature. */
export const CONTROLLER_FEATURES: Record<string, string[]>
/** The API's controllers every spec stands on: changed, the full suite runs. */
export const FULL_CONTROLLERS: string[]
/** Specs no feature or controller leads to, which the full suite runs. */
export const FULL_SUITE_SPECS: string[]
/** The browser tests for a set of changed files: the full suite with its reasons, or the specs, and whether the site's run too. */
export function e2eScope(changed: readonly string[], specs: readonly string[]): { full: boolean, reasons: string[], specs: string[], site: boolean }
/** The options of `pnpm test:e2e:affected`: the git ref to compare with, and whether only to print the choice. */
export function e2eAffectedOptions(args: readonly string[]): { base: string, dry: boolean }
