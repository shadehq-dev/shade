import { describe, expect, it } from 'vitest'
import { pluginOwnedData } from '../../kernel/plugins/owned-data.ts'
import '../../exports/core.ts'

describe('what core keeps for a plugin (review foundation 1)', () => {
  it('is registered by the features that keep it, for uninstall to back up and forget', () => {
    expect(pluginOwnedData().map(data => data.key).sort()).toEqual(['calendars', 'files', 'forms', 'kv', 'notifications', 'user-roles'])
    // Everything with rows worth keeping is backed up before it is forgotten.
    expect(pluginOwnedData().filter(data => !data.backup).map(data => data.key)).toEqual(['forms'])
  })
})
