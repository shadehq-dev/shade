import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../kernel/context.ts'
import * as tables from '../../../../exports/tables-all.ts'
import { createTestDatabase, type TestDatabase } from '../../../../kernel/db/testing.ts'
import { configureCoreLocales } from '../../../../kernel/messages.ts'
import { log } from '../../../../kernel/log.ts'
import { trace } from '../../../../kernel/trace.ts'
import { SYSTEM_ACTOR_ID } from '../../../../features/audit/server/audit.ts'
import { getPublicSite, siteWords } from '../../../../features/content-delivery/server/public.ts'

/*
 * The words the frontend packages show, sent with the site data in its language (batch ES2b): core's `site.*` texts,
 * so a `de.json` in core alone gives a German skip link, widgets, consent banner and embed notice.
 */

const CORE_LOCALES = fileURLToPath(new URL('../../../../locales', import.meta.url))
const GERMAN = fileURLToPath(new URL('../../../testing/fixtures/locales/de.json', import.meta.url))

describe('the site words', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'shade-locales-'))
    for (const file of ['en.json', 'nl.json']) copyFileSync(join(CORE_LOCALES, file), join(dir, file))
    configureCoreLocales(dir)
  })
  afterEach(() => {
    configureCoreLocales(CORE_LOCALES)
    rmSync(dir, { recursive: true, force: true })
  })

  it('are core\'s texts in the language asked for, placeholders left for the package to fill', () => {
    expect(siteWords('nl', 'en')).toMatchObject({ skipLink: 'Naar de inhoud', consent: { title: 'Jouw privacy', days: '{days} dagen' }, embed: { always: 'Altijd toestaan: {label}' } })
    expect(siteWords('en-GB', 'nl')).toMatchObject({ skipLink: 'Skip to content', colourMode: 'Colour mode', embed: { notice: 'This loads from {host} only once you allow it.' } })
  })

  it('come from a de.json once core has one, and from the site\'s default before', () => {
    expect(siteWords('de', 'nl').skipLink).toBe('Naar de inhoud')
    copyFileSync(GERMAN, join(dir, 'de.json'))
    configureCoreLocales(dir)
    const german = JSON.parse(readFileSync(GERMAN, 'utf8')) as { site: unknown }
    expect(siteWords('de-AT', 'nl')).toEqual(german.site)
  })

  it('fall back word by word, and fail for a word no file has', () => {
    writeFileSync(join(dir, 'de.json'), JSON.stringify({ site: { skipLink: 'Zum Inhalt springen' } }))
    configureCoreLocales(dir)
    expect(siteWords('de', 'en')).toMatchObject({ skipLink: 'Zum Inhalt springen', close: 'Close' })
    for (const file of ['en.json', 'nl.json', 'de.json']) {
      const json = JSON.parse(readFileSync(join(dir, file), 'utf8')) as { site: Record<string, unknown> }
      delete json.site.close
      writeFileSync(join(dir, file), JSON.stringify(json))
    }
    configureCoreLocales(dir)
    expect(() => siteWords('de', 'en')).toThrow(/close/)
  })
})

describe('the site data\'s words', () => {
  let test: TestDatabase
  beforeEach(async () => {
    test = await createTestDatabase()
    await test.db.insert(tables.settings).values({ id: 1, values: { siteName: 'Voorbeeld', siteUrl: 'https://example.org', languages: { default: 'nl', others: [{ code: 'de', visible: true }] }, defaultSeo: { titleTemplate: '%s' } } as never })
  })
  afterEach(async () => {
    configureCoreLocales(CORE_LOCALES)
    await test.drop()
  })
  const token = (): ServiceContext => ({
    db: test.db,
    log,
    trace,
    actor: { id: SYSTEM_ACTOR_ID, role: 'admin', name: 'Site build', token: { kind: 'read', actions: [] } },
    via: 'api',
    get files(): never {
      throw new Error('unused')
    },
    rebuild: { request: () => {}, flush: async () => {} }
  })

  it('are in the site data\'s language: German from a de.json in core', async () => {
    expect((await getPublicSite(token())).words.consent.title).toBe('Jouw privacy')
    const dir = mkdtempSync(join(tmpdir(), 'shade-locales-'))
    try {
      for (const file of ['en.json', 'nl.json']) copyFileSync(join(CORE_LOCALES, file), join(dir, file))
      copyFileSync(GERMAN, join(dir, 'de.json'))
      configureCoreLocales(dir)
      const site = await getPublicSite(token(), 'de')
      expect(site.words).toMatchObject({ skipLink: 'Zum Inhalt springen', consent: { title: 'Ihre Privatsphäre' }, embed: { load: 'Nur dieses laden' } })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
