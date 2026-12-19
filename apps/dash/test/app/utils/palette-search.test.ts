import { describe, expect, it } from 'vitest'
import { readSearchSource, searchReader, searchResultGroups, searchSourcesOf, type SearchFetch, type SearchSource } from '../../../app/utils/palette-search.ts'

const plugins = [
  { plugin: 'ledger', id: 'orders', label: 'ledger.sidebar.orders', icon: 'i-lucide-shopping-bag', requires: 'ledger.orders.read', route: '/orders/search' },
  { plugin: 'greeter', id: 'messages', label: 'Messages', icon: 'i-lucide-mail', requires: 'greeter.read', route: '/search' }
]
const all = () => true
const ledger: SearchSource = { key: 'ledger:orders', plugin: 'ledger', label: 'Orders', icon: 'i-lucide-shopping-bag', url: '/api/packages/ledger/orders/search' }
const answering = (body: unknown): SearchFetch => () => Promise.resolve(body)

describe('the admin’s search sources', () => {
  it('are core’s entries and contacts and the plugins’ that are on, each plugin’s route under its prefix', () => {
    const sources = searchSourcesOf(plugins, ['ledger'], [], all)
    expect(sources.map(source => [source.key, source.url])).toEqual([
      ['core:entries', '/api/search/entries'],
      ['core:contacts', '/api/contacts'],
      ['ledger:orders', '/api/packages/ledger/orders/search']
    ])
    expect(searchSourcesOf(plugins, null, [], all).map(source => source.key)).toEqual(['core:entries', 'core:contacts'])
  })

  it('leave out what the team member may not ask, and the entries while search is switched off', () => {
    const can = (action: string) => action !== 'private.read' && action !== 'greeter.read'
    expect(searchSourcesOf(plugins, ['ledger', 'greeter'], ['search'], can).map(source => source.key)).toEqual(['ledger:orders'])
  })

  it('keep only a source’s items that open its own pages, at most five; a contact opens its screen', async () => {
    const items = Array.from({ length: 7 }, (_, index) => ({ id: `o${index}`, title: `Order ${index}`, to: `/modules/ledger/orders?order=o${index}` }))
    const found = await readSearchSource(ledger, 'or', answering({ items: [{ id: 'x', title: 'Elsewhere', to: '/modules/greeter/inbox' }, ...items] }))
    expect(found).toHaveLength(5)
    expect(found).not.toContainEqual(expect.objectContaining({ id: 'x' }))

    const contacts = searchSourcesOf([], null, [], all).find(source => source.key === 'core:contacts')!
    let asked: Record<string, string | number> = {}
    const contact = await readSearchSource(contacts, 'an', (_url, query) => {
      asked = query
      return Promise.resolve({ items: [{ id: 'c 1', email: 'anna@example.org' }] })
    })
    expect(asked).toEqual({ search: 'an', perPage: 5 })
    expect(contact).toEqual([{ id: 'c 1', title: 'anna@example.org', to: '/contacts/c%201' }])
  })

  it('call a source that answers too late late, and one that answers with an error failed', async () => {
    const slow: SearchFetch = (_url, _query, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')))
    })
    expect(await readSearchSource(ledger, 'or', slow, undefined, 10)).toBe('late')
    expect(await readSearchSource(ledger, 'or', () => Promise.reject(new Error('500')))).toBe('failed')
  })
})

describe('reading the search sources', () => {
  const greeter: SearchSource = { ...ledger, key: 'greeter:messages', plugin: 'greeter' }
  const one = [{ id: '1', title: 'One', to: '/modules/ledger/orders' }]

  it('shows each source as it answers, leaves out a late one and asks nothing for less than two characters', async () => {
    let finish = () => {}
    const reader = searchReader((source) => {
      if (source.key === 'greeter:messages') return Promise.resolve('late')
      return new Promise((resolve) => {
        finish = () => resolve(one)
      })
    })
    const done = reader.search([ledger, greeter], ' or ')
    await Promise.resolve()
    await Promise.resolve()
    expect(reader.pending.value).toBe(1)
    expect(reader.results.value).toEqual({})
    finish()
    await done
    expect(reader.results.value).toEqual({ 'ledger:orders': one })
    expect(reader.pending.value).toBe(0)
    await reader.search([ledger], 'o')
    expect(reader.results.value).toEqual({})
  })

  it('forgets what was found as soon as the term changes, even an answer still on its way', async () => {
    let finish = () => {}
    const reader = searchReader(() => new Promise((resolve) => {
      finish = () => resolve(one)
    }))
    const first = reader.search([ledger], 'mok')
    finish()
    await first
    expect(reader.results.value).toEqual({ 'ledger:orders': one })
    reader.clear()
    expect(reader.results.value).toEqual({})
    const late = reader.search([ledger], 'mok')
    reader.clear()
    finish()
    await late
    expect(reader.results.value).toEqual({})
    expect(reader.pending.value).toBe(0)
  })

  it('calls a source stopped, not late, when a newer search aborts it first', async () => {
    const stop = new AbortController()
    const slow: SearchFetch = (_url, _query, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')))
    })
    const answer = readSearchSource(ledger, 'or', slow, stop.signal, 1_000)
    stop.abort()
    expect(await answer).toBe('stopped')
  })

  it('aborts an earlier search’s requests when a newer one starts or the term changes', async () => {
    const signals: AbortSignal[] = []
    const reader = searchReader((_source, _q, stop) => {
      signals.push(stop)
      return new Promise(() => {})
    })
    void reader.search([ledger], 'old')
    expect(signals[0]!.aborted).toBe(false)
    void reader.search([ledger], 'new')
    expect(signals[0]!.aborted).toBe(true)
    expect(signals[1]!.aborted).toBe(false)
    reader.clear()
    expect(signals[1]!.aborted).toBe(true)
  })

  it('drops an older search that answers after a newer one', async () => {
    const answers: ((value: { id: string, title: string, to: string }[]) => void)[] = []
    const reader = searchReader(() => new Promise((resolve) => {
      answers.push(resolve)
    }))
    const first = reader.search([ledger], 'old')
    const second = reader.search([ledger], 'new')
    answers[1]!([{ id: 'n', title: 'New', to: '/x' }])
    answers[0]!([{ id: 'o', title: 'Old', to: '/x' }])
    await Promise.all([first, second])
    expect(reader.results.value).toEqual({ 'ledger:orders': [{ id: 'n', title: 'New', to: '/x' }] })
  })
})

describe('the search palette’s groups of what was found', () => {
  it('are one per source that found something, in order, left as they are by the palette; a failed one is one line', () => {
    const sources = [ledger, { ...ledger, key: 'greeter:messages', label: 'Messages' }, { ...ledger, key: 'core:entries', label: 'app.search.entries' }]
    const groups = searchResultGroups(sources, {
      'ledger:orders': [{ id: '1', title: '2026-0001', detail: 'Anna', to: '/modules/ledger/orders?order=1' }],
      'greeter:messages': 'failed',
      'core:entries': []
    }, { name: label => label.toUpperCase(), failed: name => `${name} failed` })
    expect(groups).toEqual([
      { id: 'found-ledger:orders', label: 'ORDERS', ignoreFilter: true, items: [{ label: '2026-0001', suffix: 'Anna', icon: 'i-lucide-shopping-bag', to: '/modules/ledger/orders?order=1' }] },
      { id: 'found-greeter:messages', label: 'MESSAGES', ignoreFilter: true, items: [{ label: 'MESSAGES failed', icon: 'i-lucide-circle-alert', disabled: true }] }
    ])
  })
})
