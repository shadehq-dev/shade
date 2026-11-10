import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PLUGIN_GRANTABLE_CORE_ACTIONS, PLUGIN_PACKAGE_LEFT_OUT_REASONS, pluginUseText } from '../../../../features/plugin-manager/shared/packages.ts'

describe('the consent’s words for what a plugin’s own actor may do (decision 0008)', () => {
  const texts = (language: 'en' | 'nl') => JSON.parse(readFileSync(new URL(`../../../../features/plugin-manager/admin/locales/${language}.json`, import.meta.url), 'utf8')) as Record<string, unknown>
  const lookup = (messages: Record<string, unknown>, key: string): unknown => key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], messages)

  it('words each core action a plugin can hold, each collection verb, and the plugin’s own actions, in English and Dutch', () => {
    const actions = [...PLUGIN_GRANTABLE_CORE_ACTIONS, ...['read', 'create', 'update', 'publish', 'delete'].flatMap(verb => [`collections.posts.${verb}`, `collections.notes-pages.${verb}`]), 'notes.items.read']
    for (const language of ['en', 'nl'] as const) {
      const messages = texts(language)
      for (const action of actions) expect(typeof lookup(messages, pluginUseText(action).key), `${language}: ${action}`).toBe('string')
      expect(typeof lookup(messages, 'pluginManager.packages.consent.usesTitle'), language).toBe('string')
    }
  })

  it('names the collection and the plugin’s own action in the words', () => {
    expect(pluginUseText('collections.posts.publish')).toEqual({ key: 'pluginManager.packages.consent.uses.collection.publish', params: { collection: 'posts' } })
    expect(pluginUseText('media.update')).toEqual({ key: 'pluginManager.packages.consent.uses.core.media_update', params: {} })
    expect(pluginUseText('notes.items.read')).toEqual({ key: 'pluginManager.packages.consent.uses.own', params: { action: 'notes.items.read' } })
    expect(pluginUseText('collections.notes-pages.delete')).toEqual({ key: 'pluginManager.packages.consent.uses.collection.delete', params: { collection: 'notes-pages' } })
  })

  it('says all a grant allows: media.update replaces and crops files, content.read reaches data sources and schedules', () => {
    // What a plugin may be granted of core's own actions: each has words of its own, pinned here.
    expect(PLUGIN_GRANTABLE_CORE_ACTIONS).toEqual(['content.read', 'media.read', 'media.upload', 'media.update', 'rebuild.request'])
    const words = (language: 'en' | 'nl', action: string) => lookup(texts(language), pluginUseText(action).key)
    expect(words('en', 'media.update')).toBe('Change media in the library: replace and crop its files, and edit alt text, focal point and name')
    expect(words('nl', 'media.update')).toBe('Media in de bibliotheek wijzigen: de bestanden vervangen en bijsnijden, en de alt-tekst, het focuspunt en de naam aanpassen')
    expect(words('en', 'content.read')).toBe('Read the published site: its entries and settings, data sources and what is scheduled to publish')
    expect(words('nl', 'content.read')).toBe('De gepubliceerde site lezen: de items en instellingen, gegevensbronnen en wat gepland staat om te publiceren')
    // Asking for a rebuild on its own (decision 0013).
    expect(words('en', 'rebuild.request')).toBe('Ask for a new build of the site and the other frontends after a change of its own')
    expect(words('nl', 'rebuild.request')).toBe('Na een eigen wijziging een nieuwe build van de site en de andere frontends vragen')
  })

  it('says why the API left a package out, for every reason, in English and Dutch', () => {
    for (const language of ['en', 'nl'] as const) {
      for (const reason of PLUGIN_PACKAGE_LEFT_OUT_REASONS) expect(typeof lookup(texts(language), `pluginManager.packages.leftOutReason.${reason}`), `${language}: ${reason}`).toBe('string')
    }
  })

  it('words uploading media, and publishing and deleting any collection’s entries, plainly', () => {
    const words = (language: 'en' | 'nl', action: string) => lookup(texts(language), pluginUseText(action).key)
    expect(words('en', 'media.upload')).toBe('Upload images, PDF files and fonts to the media library')
    expect(words('nl', 'media.upload')).toBe('Afbeeldingen, pdf-bestanden en lettertypen uploaden naar de mediabibliotheek')
    expect(words('en', 'collections.notes-pages.publish')).toBe('Publish and unpublish {collection}: this changes what visitors see and starts a new build of the site')
    expect(words('nl', 'collections.notes-pages.publish')).toBe('{collection} publiceren en depubliceren: dat verandert wat bezoekers zien en start een nieuwe build van de site')
    expect(words('en', 'collections.notes-pages.delete')).toBe('Delete {collection} for good, with their earlier versions')
    expect(words('nl', 'collections.notes-pages.delete')).toBe('{collection} definitief verwijderen, met hun eerdere versies')
  })
})
