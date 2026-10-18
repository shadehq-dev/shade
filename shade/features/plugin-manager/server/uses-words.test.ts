import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PLUGIN_GRANTABLE_CORE_ACTIONS, pluginUseText } from '../shared/packages'

describe('the consent’s words for what a plugin’s own actor may do (decision 0055)', () => {
  const texts = (language: 'en' | 'nl') => JSON.parse(readFileSync(new URL(`../admin/locales/${language}.json`, import.meta.url), 'utf8')) as Record<string, unknown>
  const lookup = (messages: Record<string, unknown>, key: string): unknown => key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], messages)

  it('words each core action a plugin can hold, each collection verb, and the plugin’s own actions, in English and Dutch', () => {
    const actions = [...PLUGIN_GRANTABLE_CORE_ACTIONS, ...['read', 'create', 'update', 'publish', 'delete'].map(verb => `collections.posts.${verb}`), 'notes.items.read']
    for (const language of ['en', 'nl'] as const) {
      const messages = texts(language)
      for (const action of actions) expect(typeof lookup(messages, pluginUseText(action).key), `${language}: ${action}`).toBe('string')
      expect(typeof lookup(messages, 'plugins.packages.consent.abilities.uses'), language).toBe('string')
    }
  })

  it('names the collection and the plugin’s own action in the words', () => {
    expect(pluginUseText('collections.posts.publish')).toEqual({ key: 'plugins.packages.consent.uses.collection.publish', params: { collection: 'posts' } })
    expect(pluginUseText('media.upload')).toEqual({ key: 'plugins.packages.consent.uses.core.media_upload', params: {} })
    expect(pluginUseText('notes.items.read')).toEqual({ key: 'plugins.packages.consent.uses.own', params: { action: 'notes.items.read' } })
  })
})
