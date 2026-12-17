import { describe, expect, it } from 'vitest'
import type { ServiceContext } from '../../../../../kernel/context.ts'
import { createTestDatabase } from '../../../../../kernel/db/testing.ts'
import { addressTitles, clearModuleAddresses, entryPaths, hasAddresses, itemPathsOf, pathOf, registerAddressSource, registerItemPaths, sourceAddresses, type PublishedAddress } from '../../../../../modules/content/paths/server/addresses.ts'
import { scopeOf } from '../../../../../kernel/data/scoped.ts'
import { publicPaths } from '../../../../../modules/content/paths/server/paths.sql.ts'

const languages = { default: 'nl', visible: ['en'] }
const at = (collection: string, id: string, locale: string, slug: string): PublishedAddress => ({
  collection, id, locale, slug, path: pathOf(languages, locale, slug), title: id, noindex: false, publishedAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z'
})

describe('public addresses (decision 0003, cleanup step 4)', () => {
  it('builds paths per language: the default at /<slug>, others under their code', () => {
    expect(pathOf(languages, 'nl', 'over-ons')).toBe('/over-ons')
    expect(pathOf(languages, 'nl', '')).toBe('/')
    expect(pathOf(languages, 'en', 'about')).toBe('/en/about')
    expect(pathOf(languages, 'en', '')).toBe('/en')
  })

  it('gathers every source, the earlier one winning an address two of them claim, sorted by path', async () => {
    registerAddressSource({ name: 'test-pages', covers: collection => collection === 'test-pages', list: async () => [at('test-pages', 'p1', 'nl', 'nieuws'), at('test-pages', 'p2', 'nl', 'agenda')] })
    registerAddressSource({ name: 'test-items', covers: collection => collection === 'test-posts', list: async () => [at('test-posts', 'i1', 'nl', 'nieuws'), at('test-posts', 'i2', 'en', 'nieuws/open-day')] })
    const addresses = await sourceAddresses({} as ServiceContext, languages)
    expect(addresses.map(address => `${address.path} ${address.id}`)).toEqual(['/agenda p2', '/en/nieuws/open-day i2', '/nieuws p1'])
    expect(hasAddresses('test-posts')).toBe(true)
    expect(hasAddresses('test-forms')).toBe(false)
  })

  it('finds the paths of linked entries in one language: their own paths, else its list; entries without an address are left out', async () => {
    registerAddressSource({ name: 'links-own', covers: collection => collection === 'links-a', list: async () => [], paths: async (_ctx, _languages, entries, locale) => new Map(entries.map(entry => [entry.id, `/${locale}/own/${entry.id}`])) })
    registerAddressSource({ name: 'links-listed', covers: collection => collection === 'links-b', list: async () => [at('links-b', 'b1', 'nl', 'een'), at('links-b', 'b1', 'en', 'one')] })
    const ask = (links: { collection: string, id: string }[], locale: string) => entryPaths({} as ServiceContext, languages, links, locale)
    const found = await ask([{ collection: 'links-a', id: 'a1' }, { collection: 'links-b', id: 'b1' }, { collection: 'links-b', id: 'b2' }, { collection: 'links-none', id: 'n1' }, { collection: 'links-a', id: 'a1' }], 'en')
    expect([...found]).toEqual([['a1', '/en/own/a1'], ['b1', '/en/one']])
    expect([...await ask([{ collection: 'links-b', id: 'b1' }], 'nl')]).toEqual([['b1', '/een']])
  })

  it('runs a module\'s item paths as the module, not as the part that asks', async () => {
    const test = await createTestDatabase()
    try {
      let owner: string | undefined
      registerItemPaths('shop', async (db) => {
        owner = scopeOf(db)?.owner
        return null
      })
      expect(await itemPathsOf({ db: test.db }, 'products')).toBeNull()
      expect(owner).toBe('package:shop')
    } finally {
      clearModuleAddresses()
      await test.drop()
    }
  })

  it('gives titles by id in the default language only, from the address index, and none for entries without an address', async () => {
    registerAddressSource({ name: 'titles', covers: collection => collection === 'titles-a', list: async () => [] })
    const test = await createTestDatabase()
    try {
      const row = (address: PublishedAddress, live = true) => ({ key: `${address.id}:${address.locale}`, path: address.path, live, collection: address.collection, slug: address.slug, title: address.title, noindex: address.noindex, entryPublishedAt: address.publishedAt, entryUpdatedAt: address.updatedAt })
      await test.owner.insert(publicPaths).values([row(at('titles-a', 't1', 'nl', 'titel')), row(at('titles-a', 't1', 'en', 'title')), row(at('titles-a', 't2', 'nl', 'offline'), false)])
      const ctx = { db: test.db } as ServiceContext
      expect([...await addressTitles(ctx, languages, ['t1', 't2', 'missing'])]).toEqual([['t1', 't1']])
      expect((await addressTitles(ctx, languages, [])).size).toBe(0)
    } finally {
      await test.drop()
    }
  })
})
