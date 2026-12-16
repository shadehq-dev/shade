import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { OutboundRefusal } from '../../../../kernel/outbound.ts'
import { cataloguePolicy, catalogueSourceOf, defaultCatalogueSource, DEFAULT_CATALOGUE_ADDRESS, fetchCatalogueIndex, fetchCataloguePackage, fetchFlavourList, type CatalogueSource } from '../../../../features/packages/server/catalogue-fetch.ts'
import { CATALOGUE_INDEX_PATH, flavourPath, packagePath } from '../../../../features/packages/shared/flavour.ts'

/*
 * The catalogue's fetch (batch RS6c): `SHADE_MODULE_CATALOGUE` is an address or a mirror folder; the fetch goes
 * through the outbound guard to a fixed path — `index.json`, `flavours/<id>.json`, `packages/<name>-<version>.json` —
 * with no query, no cookie and no header naming the instance.
 */

const FLAVOUR = flavourPath('shop')
const PACKAGE = packagePath('leaflets', '1.2.0')

describe('catalogueSourceOf', () => {
  it('reads an address, a folder, or nothing', () => {
    expect(catalogueSourceOf(null)).toBeNull()
    expect(catalogueSourceOf('')).toBeNull()
    expect(catalogueSourceOf('  ')).toBeNull()
    expect(catalogueSourceOf('https://catalogue.shadehq.dev')).toEqual({ kind: 'address', url: new URL('https://catalogue.shadehq.dev') })
    expect(catalogueSourceOf('http://localhost:8080/catalogue/')).toEqual({ kind: 'address', url: new URL('http://localhost:8080/catalogue/') })
    expect(catalogueSourceOf('/srv/mirror')).toEqual({ kind: 'folder', dir: '/srv/mirror' })
    expect(defaultCatalogueSource()).toEqual({ kind: 'address', url: new URL(DEFAULT_CATALOGUE_ADDRESS) })
    expect(() => catalogueSourceOf('https://user:pass@example.com')).toThrow(/no user name or password/)
  })
})

describe('cataloguePolicy', () => {
  const base = new URL('https://catalogue.example.test')
  const policy = cataloguePolicy(base)

  it('allows only the configured origin and the fixed paths, with no query', () => {
    for (const path of [`/${CATALOGUE_INDEX_PATH}`, `/${FLAVOUR}`, `/${PACKAGE}`]) {
      expect(policy.check(new URL(`https://catalogue.example.test${path}`), 0)).toEqual({ allow: true })
    }
    expect(policy.check(new URL('https://other.example.test/index.json'), 0)).toEqual({ allow: false, reason: 'host' })
    expect(policy.check(new URL('https://catalogue.example.test/index.json?instance=abc'), 0)).toEqual({ allow: false, reason: 'address' })
    expect(policy.check(new URL('https://catalogue.example.test/admin'), 0)).toEqual({ allow: false, reason: 'address' })
    expect(policy.check(new URL('https://catalogue.example.test/packages/leaflets.json'), 0)).toEqual({ allow: false, reason: 'address' })
    expect(policy.check(new URL(`https://catalogue.example.test/${FLAVOUR}/extra`), 0)).toEqual({ allow: false, reason: 'address' })
    expect(policy.check(new URL('http://catalogue.example.test/index.json'), 0)).toEqual({ allow: false, reason: 'host' })
  })
})

describe('the fetch at fixed paths', () => {
  it('reads the fixed paths from a mirror folder', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'shade-mirror-'))
    try {
      await mkdir(join(dir, 'flavours'))
      await mkdir(join(dir, 'packages'))
      await writeFile(join(dir, CATALOGUE_INDEX_PATH), JSON.stringify({ kind: 'index' }))
      await writeFile(join(dir, FLAVOUR), JSON.stringify({ kind: 'flavour' }))
      await writeFile(join(dir, PACKAGE), JSON.stringify({ kind: 'package' }))
      const source: CatalogueSource = { kind: 'folder', dir }
      expect(await fetchCatalogueIndex(source)).toEqual({ kind: 'index' })
      expect(await fetchFlavourList(source, 'shop')).toEqual({ kind: 'flavour' })
      expect(await fetchCataloguePackage(source, 'leaflets', '1.2.0')).toEqual({ kind: 'package' })
      // A name that builds no fixed path is an error, not a read.
      await expect(fetchCataloguePackage(source, '../index', '1.2.0')).rejects.toThrow(/could not be read|outside its folder/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('reads an address through the outbound guard, seeing exactly the fixed paths and no instance data', async () => {
    const calls: { url: string, headers: Record<string, string> }[] = []
    const files: Record<string, unknown> = {
      [`/${CATALOGUE_INDEX_PATH}`]: { kind: 'index' },
      [`/${FLAVOUR}`]: { kind: 'flavour' },
      [`/${PACKAGE}`]: { kind: 'package' }
    }
    const source: CatalogueSource = { kind: 'address', url: new URL('https://catalogue.example.test') }
    // A fake address server: every call recorded, each fixed path answered.
    const seams = {
      resolve: async () => ['93.184.216.34'],
      send: async (url: URL, request: { headers: Headers }) => {
        calls.push({ url: url.pathname + url.search, headers: Object.fromEntries(request.headers.entries()) })
        const body = files[url.pathname]
        if (!body) return new Response('not found', { status: 404 })
        return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
      }
    }
    expect(await fetchCatalogueIndex(source, seams)).toEqual({ kind: 'index' })
    expect(await fetchFlavourList(source, 'shop', seams)).toEqual({ kind: 'flavour' })
    expect(await fetchCataloguePackage(source, 'leaflets', '1.2.0', seams)).toEqual({ kind: 'package' })
    // Exactly the fixed paths, no query, and no cookie, authorization or other header naming the instance.
    expect(calls.map(call => call.url)).toEqual([`/${CATALOGUE_INDEX_PATH}`, `/${FLAVOUR}`, `/${PACKAGE}`])
    for (const call of calls) expect(Object.keys(call.headers)).toEqual(['accept'])
    // A non-200 is an error naming the path.
    await expect(fetchCataloguePackage(source, 'absent', '1.0.0', seams)).rejects.toThrow(/answered 404 for packages\/absent-1\.0\.0\.json/)
  })

  it('refuses a call with a query through the guard, before anything is sent', async () => {
    let sent = 0
    const seams = {
      resolve: async () => ['93.184.216.34'],
      send: async () => {
        sent++
        return new Response('{}', { status: 200 })
      }
    }
    const source: CatalogueSource = { kind: 'address', url: new URL('https://catalogue.example.test') }
    await expect(fetchCatalogueIndex(source, seams)).resolves.toEqual({})
    expect(sent).toBe(1)
    // The policy refuses a query outright: the fetch builds none, and the guard would stop one anyway.
    const policy = cataloguePolicy(source.url)
    const { guardedFetch } = await import('../../../../kernel/outbound.ts')
    await expect(guardedFetch('https://catalogue.example.test/index.json?instance=abc', { method: 'GET' }, policy, { ...seams, owner: 'packages' })).rejects.toThrow(OutboundRefusal)
    expect(sent).toBe(1)
  })
})

describe('the fixed path names', () => {
  it('builds them from a name and version only', () => {
    expect(CATALOGUE_INDEX_PATH).toBe('index.json')
    expect(flavourPath('shop')).toBe('flavours/shop.json')
    expect(packagePath('leaflets', '1.2.0')).toBe('packages/leaflets-1.2.0.json')
  })
})
