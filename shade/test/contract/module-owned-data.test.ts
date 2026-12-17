import { describe, expect, it } from 'vitest'
import { moduleOwnedData } from '../../kernel/modules/owned-data.ts'
import '../../exports/core.ts'
// The files module's server entry registers its owned data; the runtime loader imports it by folder, and this test's
// static graph needs the import spelled out (the media move took the old transitive edge with it).
import '../../modules/files/files/server/files.ts'

describe('what core keeps for a plugin (review foundation 1)', () => {
  it('is registered by the features that keep it, for uninstall to back up and forget', () => {
    expect(moduleOwnedData().map(data => data.key).sort()).toEqual(['account-roles', 'data-migrations', 'entry-groups', 'files', 'holds', 'jobs', 'kv', 'member-runs', 'notifications', 'time-rules', 'trash'])
    // Everything with rows worth keeping is backed up before it is forgotten; jobs not finished are work in flight and a
    // task's progress is the instance's, not records.
    expect(moduleOwnedData().filter(data => !data.backup).map(data => data.key).sort()).toEqual(['data-migrations', 'jobs', 'member-runs'])
  })
})
