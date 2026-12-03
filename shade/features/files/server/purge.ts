import { registerCapabilityPurge } from '../../retention/server/index.ts'
import { purgeFiles } from './files.ts'

/*
 * Private files' purge (decision 0017; plugin platform design §3.6), as kv's: each plugin whose `files` declares a
 * retention kind loses the files written before that kind's period (by `created_at`), also while it is off, in
 * retention's own purge and preview (review foundation 2).
 */
registerCapabilityPurge({ capability: 'files', noun: count => (count === 1 ? 'private file' : 'private files'), purge: (db, plugin, before) => purgeFiles({ db }, plugin, before) })
