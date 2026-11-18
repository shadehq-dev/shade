import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import '../../../../exports/manifest-parts.ts'
import { activeConsentCategories, publicConsentCategories } from '../../../../features/consent/server/consent.ts'
import { setPluginMessages } from '../../../../kernel/messages.ts'
import { loadPlugins } from '../../../../kernel/plugins/loader.ts'
import type { ShadePlugin } from '../../../../kernel/plugins/define.ts'

/*
 * A category's texts on the site (batch ES2): keys into its plugin's locale files, in the page's language, so a third
 * language is one more file.
 */

const maps = { key: 'embed', label: 'consent.maps.label', description: 'consent.maps.description', purpose: 'consent.maps.purpose' }
const plugin = { name: 'maps', version: '1.0.0', description: 'Maps', consent: { categories: [maps] } } as ShadePlugin

const files = {
  en: { 'consent.maps.label': 'Maps', 'consent.maps.description': 'Load maps from the map service.', 'consent.maps.purpose': 'Show the map on the page.' },
  nl: { 'consent.maps.label': 'Kaarten', 'consent.maps.description': 'Kaarten van de kaartendienst laden.', 'consent.maps.purpose': 'De kaart op de pagina tonen.' }
}

describe('consent categories in a page\'s language', () => {
  beforeEach(async () => {
    await loadPlugins([plugin], { db: {} as never, migrate: false })
  })
  afterEach(async () => {
    setPluginMessages('maps', {})
    await loadPlugins([], { db: {} as never, migrate: false })
  })

  const published = async (locale: string, siteDefault: string) => publicConsentCategories(await activeConsentCategories({} as never), locale, siteDefault)

  it('reads the texts from the plugin\'s file for the page\'s language, else the site\'s default, else English', async () => {
    setPluginMessages('maps', files)
    expect((await published('nl-BE', 'en'))[0]).toMatchObject({ key: 'maps.embed', label: 'Kaarten', description: 'Kaarten van de kaartendienst laden.', purpose: 'De kaart op de pagina tonen.' })
    expect((await published('de', 'nl'))[0]?.label).toBe('Kaarten')
    expect((await published('de', 'fr'))[0]?.label).toBe('Maps')
  })

  it('shows a German page German texts once there is a de.json, and its version changes with it', async () => {
    setPluginMessages('maps', files)
    const before = (await published('de-AT', 'nl'))[0]!
    setPluginMessages('maps', { ...files, de: { 'consent.maps.label': 'Karten', 'consent.maps.purpose': 'Die Karte auf der Seite zeigen.' } })
    const after = (await published('de-AT', 'nl'))[0]!
    expect(after).toMatchObject({ label: 'Karten', purpose: 'Die Karte auf der Seite zeigen.' })
    // A text the German file leaves out comes from the site's default language.
    expect(after.description).toBe('Kaarten van de kaartendienst laden.')
    expect(after.version).not.toBe(before.version)
  })
})
