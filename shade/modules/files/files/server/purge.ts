import { registerCapabilityPurge } from '../../../../features/retention/server/index.ts'
import { purgeFiles } from './files.ts'
import { own } from './data.ts'

/*
 * Private files' purge (decision 0017; module platform design §3.6), as kv's: each module whose `files` declares a
 * retention kind loses the files written before that kind's period (by `created_at`), also while it is off, in
 * retention's own purge and preview (review foundation 2).
 */
registerCapabilityPurge({ capability: 'files', noun: count => (count === 1 ? 'private file' : 'private files'), purge: own((db, plugin, before) => purgeFiles({ db }, plugin, before)) })
