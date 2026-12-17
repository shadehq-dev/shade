/*
 * The files part's front door (decision 0003): every trusted module's private files (decision 0013 point 17), kept in
 * Postgres and never served.
 */
// Its purge by retention kind registers with retention when the part loads.
import './purge.ts'

export * from './files.ts'
export { readFileHashes, sampleFileHashes } from './hashes.ts'
