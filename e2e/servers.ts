import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { nameSuffix, portOffset } from '../scripts/test-slot.mjs'

/*
 * The browser tests run on several workers at once (E2E_WORKERS, default 3), each against a server of its own: its
 * own API process, database, uploads and port, so no test sees what another worker's tests change. Worker `n`
 * (Playwright's parallelIndex) uses server `n` (e2e/test.ts). Modules' tests run one worker and one server
 * (module-config.ts).
 */
export const E2E_WORKERS = Math.max(1, Number(process.env.E2E_WORKERS ?? 3))
const BASE_PORT = Number(process.env.E2E_PORT ?? 4310 + portOffset())

/** Server `index`'s port (4310, 4311, … in slot 0, 100 higher per test slot, unless E2E_PORT moves them). */
export const e2ePort = (index: number): number => BASE_PORT + index

/** Server `index`'s address. localhost, not 127.0.0.1: passkeys (WebAuthn) need a host name. */
export const e2eBaseUrl = (index: number): string => `http://localhost:${e2ePort(index)}`

/**
 * One more server, after the workers' own, whose admin has an address of its own (`SHADE_ADMIN_URL`, decision 0003
 * point 13): the API at `localhost`, the admin at `admin.localhost` (a browser reaches every `*.localhost` on this
 * machine). Only `admin-address.spec.ts` uses it, and starts it (address-server.ts).
 */
export const E2E_ADDRESS_SERVER = E2E_WORKERS

/** The admin's own address on that server. */
export const e2eAdminAddress = (): string => `http://admin.localhost:${e2ePort(E2E_ADDRESS_SERVER)}`

/** Server `index`'s database on the test server: `<db>_e2e`, `<db>_e2e_1`, … */
export const e2eDatabaseName = (database: string, index: number): string => `${database || 'shade'}_e2e${index ? `_${index}` : ''}${nameSuffix()}`

// One id per run, made where the run starts (the runner reads this file first); its servers and workers inherit it.
process.env.E2E_RUN ??= randomBytes(4).toString('hex')

/**
 * What server `index`'s keys and channels in the run's Redis start with: its own, so the run's servers never share
 * schedules' due times (decision 0004 point 3) or messages, and this run's own, so no rate-limit count, lease or cache
 * left by an earlier run on the same Redis carries over. A spec that announces to the server uses it too.
 */
export const e2eRedisPrefix = (index: number): string => `shade-e2e-${index}-${process.env.E2E_RUN}:`

/** The signed-in admin's session on server `index` (auth.setup.ts writes it). */
export const e2eAuthFile = (index: number): string => fileURLToPath(new URL(`.auth/admin-${index}.json`, import.meta.url))
