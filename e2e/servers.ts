import { fileURLToPath } from 'node:url'

/*
 * The browser tests run on several workers at once (E2E_WORKERS, default 3), each against a server of its own: its
 * own API process, database, uploads and port, so no test sees what another worker's tests change. Worker `n`
 * (Playwright's parallelIndex) uses server `n` (e2e/test.ts). Plugins' tests run one worker and one server
 * (plugin-config.ts).
 */
export const E2E_WORKERS = Math.max(1, Number(process.env.E2E_WORKERS ?? 3))
const BASE_PORT = Number(process.env.E2E_PORT ?? 4310)

/** Server `index`'s port (4310, 4311, … unless E2E_PORT moves them). */
export const e2ePort = (index: number): number => BASE_PORT + index

/** Server `index`'s address. localhost, not 127.0.0.1: passkeys (WebAuthn) need a host name. */
export const e2eBaseUrl = (index: number): string => `http://localhost:${e2ePort(index)}`

/** Server `index`'s database on the test server: `<db>_e2e`, `<db>_e2e_1`, … */
export const e2eDatabaseName = (database: string, index: number): string => `${database || 'shade'}_e2e${index ? `_${index}` : ''}`

/** The signed-in admin's session on server `index` (auth.setup.ts writes it). */
export const e2eAuthFile = (index: number): string => fileURLToPath(new URL(`.auth/admin-${index}.json`, import.meta.url))
