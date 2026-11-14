/** Types of dev-check.mjs (`pnpm dev:check`: does `pnpm dev` start every app). */
export interface DevApp { name: string, url: string, mustBeOk: boolean }
/** The API, whose health must be 200, and the admin, up on any answer. */
export declare const DEV_APPS: DevApp[]
/** Runs `command`, waits until every app answers, then stops it and everything it started. */
export declare function devCheck(options?: { command?: string, apps?: DevApp[], timeoutMs?: number, pollMs?: number, log?: (line: string) => void }): Promise<{ ok: boolean, message: string }>
