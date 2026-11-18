import { describe, expect, it } from 'vitest'
import { pluginOwnedData } from '../../kernel/plugins/owned-data.ts'
import '../../exports/core.ts'

describe('what core keeps for a plugin (review foundation 1)', () => {
  it('is registered by the features that keep it, for uninstall to back up and forget', () => {
    expect(pluginOwnedData().map(data => data.key).sort()).toEqual(['data-migrations', 'entry-groups', 'files', 'forms', 'holds', 'jobs', 'kv', 'member-runs', 'notifications', 'outdated-translations', 'time-rules', 'trash', 'user-roles'])
    // Everything with rows worth keeping is backed up before it is forgotten; jobs not finished are work in flight and a
    // task's progress is the instance's, not records.
    expect(pluginOwnedData().filter(data => !data.backup).map(data => data.key).sort()).toEqual(['data-migrations', 'forms', 'jobs', 'member-runs'])
  })
})
