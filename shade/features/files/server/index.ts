/*
 * The files part's front door (decision 0004): every trusted plugin's private files (decision 0010 point 21), kept in
 * Postgres and never served.
 */
// Its purge by retention kind registers with retention when the part loads.
import './purge.ts'

export * from './files.ts'
export { readFileHashes, sampleFileHashes, type FileHash } from './hashes.ts'
