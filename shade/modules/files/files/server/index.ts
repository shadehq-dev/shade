/*
 * The files part's front door (decision 0003): every trusted module's private files (decision 0013 point 17), kept in
 * Postgres and never served — and the storage driver behind `ctx.files` (RS10f: the kernel's context names no module,
 * so the driver is the port the API registered with the kernel at start, read here).
 */
// Its purge by retention kind registers with retention when the part loads.
import './purge.ts'

import { requiredFilesPort } from '../../../../kernel/service-ports.ts'
import type { FilesDriver } from '../../../../kernel/ports.ts'

/**
 * The storage driver (local or S3) the API registered with the kernel at start (RS10f): where uploaded files live.
 * Core's media and delivery read the same registered port (as `ctx.files` before); the module SDK's `ctx.files` reads
 * it too. Refused when no driver was registered.
 */
export function filesDriver(ctx?: object): FilesDriver {
  return requiredFilesPort(ctx)
}

export * from './files.ts'
export { readFileHashes, sampleFileHashes } from './hashes.ts'
