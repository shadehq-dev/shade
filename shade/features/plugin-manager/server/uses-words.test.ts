import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PLUGIN_ABILITY_KINDS, PLUGIN_GRANTABLE_CORE_ACTIONS, pluginUseText } from '../shared/packages'

describe('the consent’s words for what a plugin’s own actor may do (decision 0055)', () => {
  const texts = (language: 'en' | 'nl') => JSON.parse(readFileSync(new URL(`../admin/locales/${language}.json`, import.meta.url), 'utf8')) as Record<string, unknown>
  const lookup = (messages: Record<string, unknown>, key: string): unknown => key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], messages)

  it('words each core action a plugin can hold, each collection verb, and the plugin’s own actions, in English and Dutch', () => {
    const actions = [...PLUGIN_GRANTABLE_CORE_ACTIONS, ...['read', 'create', 'update', 'publish', 'delete'].flatMap(verb => [`collections.posts.${verb}`, `collections.pages.${verb}`]), 'notes.items.read']
    for (const language of ['en', 'nl'] as const) {
      const messages = texts(language)
      for (const action of actions) expect(typeof lookup(messages, pluginUseText(action).key), `${language}: ${action}`).toBe('string')
      expect(typeof lookup(messages, 'plugins.packages.consent.abilities.uses'), language).toBe('string')
    }
  })

  it('names the collection and the plugin’s own action in the words', () => {
    expect(pluginUseText('collections.posts.publish')).toEqual({ key: 'plugins.packages.consent.uses.collection.publish', params: { collection: 'posts' } })
    expect(pluginUseText('media.update')).toEqual({ key: 'plugins.packages.consent.uses.core.media_update', params: {} })
    expect(pluginUseText('notes.items.read')).toEqual({ key: 'plugins.packages.consent.uses.own', params: { action: 'notes.items.read' } })
    // Publishing and deleting the site's pages have words of their own; the other verbs of pages name the collection.
    expect(pluginUseText('collections.pages.publish')).toEqual({ key: 'plugins.packages.consent.uses.pages.publish', params: {} })
    expect(pluginUseText('collections.pages.delete')).toEqual({ key: 'plugins.packages.consent.uses.pages.delete', params: {} })
    expect(pluginUseText('collections.pages.read')).toEqual({ key: 'plugins.packages.consent.uses.collection.read', params: { collection: 'pages' } })
  })

  it('says all a grant allows: media.update replaces and crops files, site.read reaches redirects, data sources and schedules', () => {
    // What a plugin may be granted of core's own actions: each has words of its own, pinned here.
    expect(PLUGIN_GRANTABLE_CORE_ACTIONS).toEqual(['site.read', 'media.read', 'media.upload', 'media.update', 'theme.read'])
    const words = (language: 'en' | 'nl', action: string) => lookup(texts(language), pluginUseText(action).key)
    expect(words('en', 'media.update')).toBe('Change media in the library: replace and crop its files, and edit alt text, focal point and name')
    expect(words('nl', 'media.update')).toBe('Media in de bibliotheek wijzigen: de bestanden vervangen en bijsnijden, en de alt-tekst, het focuspunt en de naam aanpassen')
    expect(words('en', 'site.read')).toBe('Read the published site: its pages, entries and settings, redirects, data sources and what is scheduled to publish')
    expect(words('nl', 'site.read')).toBe('De gepubliceerde site lezen: de pagina\'s, items en instellingen, de doorverwijzingen, gegevensbronnen en wat gepland staat om te publiceren')
  })

  it('words every kind of ability, receiving form submissions plainly (decision 0055)', () => {
    for (const language of ['en', 'nl'] as const) {
      for (const kind of PLUGIN_ABILITY_KINDS) expect(typeof lookup(texts(language), `plugins.packages.consent.abilities.${kind}`), `${language}: ${kind}`).toBe('string')
    }
    expect(lookup(texts('en'), 'plugins.packages.consent.abilities.formSubmissions')).toBe('Can receive the submissions of forms you connect to it')
    expect(lookup(texts('nl'), 'plugins.packages.consent.abilities.formSubmissions')).toBe('Kan de inzendingen ontvangen van formulieren die je eraan koppelt')
  })

  it('words uploading media and publishing and deleting the site’s pages plainly (decided with Dimitri)', () => {
    const words = (language: 'en' | 'nl', action: string) => lookup(texts(language), pluginUseText(action).key)
    expect(words('en', 'media.upload')).toBe('Upload images, PDF files and fonts to the media library')
    expect(words('nl', 'media.upload')).toBe('Afbeeldingen, pdf-bestanden en lettertypen uploaden naar de mediabibliotheek')
    expect(words('en', 'collections.pages.publish')).toBe('Publish and unpublish the site’s pages: this changes what visitors see and starts a new build of the site')
    expect(words('nl', 'collections.pages.publish')).toBe('De pagina’s van de site publiceren en depubliceren: dat verandert wat bezoekers zien en start een nieuwe build van de site')
    expect(words('en', 'collections.pages.delete')).toBe('Delete the site’s pages for good, with their earlier versions')
    expect(words('nl', 'collections.pages.delete')).toBe('De pagina’s van de site definitief verwijderen, met hun eerdere versies')
  })
})
