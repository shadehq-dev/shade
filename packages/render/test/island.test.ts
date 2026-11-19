import { describe, expect, it, vi } from 'vitest'
import type { TreeNode } from '@shadestack/tree'
import { toHtml } from '../src/html.ts'
import { createIsland, type IslandError } from '../src/island.ts'
import { resolvePage, type LibraryComponent } from '../src/resolve.ts'
import type { ClientIslandData } from '../src/resolved.ts'
import { bound, el, ex, lit, text, tree } from '../src/test-helpers.ts'

/** The first client island of a page with these nodes in one island with this state. */
function islandOf(children: TreeNode[], state: Record<string, unknown>, input: Record<string, unknown> = {}): ClientIslandData {
  const result = resolvePage({ tree: tree({ id: 'ci', type: 'island', render: 'client', state, children } as TreeNode), locale: 'en', ...input })
  // What fails in the first view is reported as the island's issue (resolve.test.ts); the rest must be clean.
  expect(result.issues.filter(issue => issue.island === undefined)).toEqual([])
  return result.islands[0]!
}

const click = (actions: unknown[]) => [{ on: 'click' as const, actions: actions as never }]

describe('client islands (decision 0017)', () => {
  it('changes state on events and shows it, with values of exactly the state\'s type', async () => {
    const data = islandOf([
      el('b', 'button', { type: 'button' }, [text('t', bound('formatNumber(state.count)'))], { events: click([{ action: 'setState', state: 'count', value: ex('state.count + 1') }]) }),
      el('o', 'button', { type: 'button' }, [text('u', 'Toggle')], { events: click([{ action: 'toggleState', state: 'open' }]) }),
      { id: 'if', type: 'if', condition: bound('state.open'), then: [el('p', 'p', {}, [text('v', 'Open')])], else: [] } as TreeNode
    ], { count: { type: 'number', initial: lit(1) }, open: { type: 'boolean', initial: lit(false) } })
    const island = createIsland(data)
    const view = () => toHtml(island.view())
    expect(view()).toBe('<button type="button" data-shade-on="0">1</button><button type="button" data-shade-on="1">Toggle</button>')
    const seen = vi.fn()
    island.subscribe(seen)
    await island.dispatch(0, 'click', { value: '', checked: false })
    await island.dispatch(1, 'click', { value: '', checked: false })
    expect(view()).toBe('<button type="button" data-shade-on="0">2</button><button type="button" data-shade-on="1">Toggle</button><p>Open</p>')
    expect(seen).toHaveBeenCalledTimes(2)
    expect(island.answers(0, 'keydown')).toBeNull()
  })

  it('reads what was typed, and refuses a value that doesn\'t fit the state, reporting it without the value', async () => {
    const data = islandOf([
      el('i', 'input', { type: 'text' }, undefined, { events: [{ on: 'input', actions: [{ action: 'setState', state: 'query', value: ex('event.value') }] }] }),
      el('n', 'input', { type: 'text' }, undefined, { events: [{ on: 'input', actions: [{ action: 'setState', state: 'count', value: ex('length(event.value)') }, { action: 'setState', state: 'query', value: ex('\'after\'') }] }] }),
      text('t', bound('state.query'))
    ], { query: { type: 'text', initial: lit('') }, count: { type: 'boolean', initial: lit(false) } })
    const errors: IslandError[] = []
    const island = createIsland(data, { onError: error => errors.push(error) })
    await island.dispatch(0, 'input', { value: 'rope <b>', checked: false })
    expect(toHtml(island.view())).toContain('rope &lt;b&gt;')
    // A number into on/off state: refused, and the actions after it don't run.
    await island.dispatch(1, 'input', { value: 'secret text', checked: false })
    expect(island.state().query).toBe('rope <b>')
    expect(errors).toEqual([{ island: 'ci', place: 'setState', code: 'type' }])
    expect(JSON.stringify(errors)).not.toContain('secret')
  })

  it('navigates only to URLs on the links\' allow-list, whatever was typed', async () => {
    const data = islandOf([
      el('i', 'input', { type: 'url' }, undefined, { events: [{ on: 'input', actions: [{ action: 'setState', state: 'to', value: ex('event.value') }] }] }),
      el('a', 'button', { type: 'button' }, [text('t', 'Go')], { events: click([{ action: 'navigate', to: bound('state.to') }]) })
    ], { to: { type: 'text', initial: lit('/start') } })
    const navigate = vi.fn()
    const errors: IslandError[] = []
    const island = createIsland(data, { navigate, onError: error => errors.push(error) })
    expect(island.answers(1, 'click')).toEqual({ prevent: true })
    await island.dispatch(1, 'click', { value: '', checked: false })
    for (const url of ['javascript:alert(1)', ' JavaScript:alert(1)', 'java\tscript:alert(1)', 'data:text/html,x', '//evil.example']) {
      await island.dispatch(0, 'input', { value: url, checked: false })
      await island.dispatch(1, 'click', { value: '', checked: false })
    }
    await island.dispatch(0, 'input', { value: 'https://example.com/next', checked: false })
    await island.dispatch(1, 'click', { value: '', checked: false })
    expect(navigate.mock.calls).toEqual([['/start'], ['https://example.com/next']])
    expect(errors.map(error => error.code)).toEqual(['url', 'url', 'url', 'url', 'url'])
  })

  it('checks live URL attributes in the browser too', () => {
    const data = islandOf([el('a', 'a', { href: bound('state.to') }, [text('t', 'x')])], { to: { type: 'text', initial: lit('javascript:alert(1)') } })
    const errors: IslandError[] = []
    expect(toHtml(createIsland(data, { onError: error => errors.push(error) }).view())).toBe('<a>x</a>')
    expect(errors).toEqual([{ island: 'ci', place: 'attributes.href', code: 'url' }])
  })

  it('calls a plugin\'s visitor route with the body\'s values', async () => {
    const data = islandOf([
      el('b', 'button', { type: 'button' }, [text('t', 'Save')], { events: click([{ action: 'callRoute', plugin: 'wishlist', route: '/items', method: 'POST', body: { name: ex('state.name'), page: ex('entry.title') } }]) })
    ], { name: { type: 'text', initial: lit('Rope') } }, { entry: { title: 'Shop', secret: 'x' } })
    const callRoute = vi.fn(async () => null)
    await createIsland(data, { callRoute }).dispatch(0, 'click', { value: '', checked: false })
    expect(callRoute).toHaveBeenCalledWith('wishlist', '/items', { method: 'POST', baseUrl: '', body: { name: 'Rope', page: 'Shop' } })
    expect(JSON.stringify(data)).not.toContain('secret')
  })

  it('keeps a route\'s answer and says how the call went; a call that doesn\'t go well stops the actions after it', async () => {
    const call = { action: 'callRoute', plugin: 'bookings', route: '/slots', method: 'GET', query: { offset: ex('state.offset'), tags: ex('state.tags') }, result: 'slots', status: 'how' }
    const data = islandOf([
      el('b', 'button', { type: 'button' }, [text('t', 'Later')], { events: click([call, { action: 'setState', state: 'offset', value: ex('state.offset + 7') }]) }),
      { id: 'e', type: 'each', source: bound('state.slots.days'), item: 'day', key: ex('day.label'), children: [text('d', bound('day.label'))] } as TreeNode,
      text('h', bound('state.how'))
    ], { offset: { type: 'number', initial: lit(0) }, tags: { type: 'list', items: 'text', initial: lit(['a']) }, slots: { type: 'answer', route: { plugin: 'bookings', method: 'GET', route: '/slots' }, initial: lit(null) }, how: { type: 'text', initial: lit('') } })
    let fail: number | null = null
    let key = ''
    const callRoute = vi.fn(async () => {
      if (fail !== null) throw Object.assign(new Error('no'), { status: fail, key })
      return { days: [{ label: 'Monday 2 November' }] }
    })
    const errors: IslandError[] = []
    const island = createIsland(data, { callRoute, onError: error => errors.push(error) })
    await island.dispatch(0, 'click', { value: '', checked: false })
    // Only text, numbers and on/off go in the address.
    expect(callRoute).toHaveBeenCalledWith('bookings', '/slots', { method: 'GET', baseUrl: '', query: { offset: 0 } })
    expect(toHtml(island.view())).toContain('Monday 2 November')
    expect(island.state()).toMatchObject({ offset: 7, how: 'done' })
    for (const [status, how] of [[429, 'busy'], [422, 'refused'], [401, 'refused'], [500, 'failed']] as const) {
      fail = status
      await island.dispatch(0, 'click', { value: '', checked: false })
      expect(island.state()).toMatchObject({ offset: 7, how })
    }
    // SHADE in maintenance mode (decision 0002 point 16): closed, not failed; another 503 is still failed.
    fail = 503
    await island.dispatch(0, 'click', { value: '', checked: false })
    expect(island.state()).toMatchObject({ how: 'failed' })
    key = 'api.errors.maintenance'
    await island.dispatch(0, 'click', { value: '', checked: false })
    expect(island.state()).toMatchObject({ how: 'closed' })
    // The last answer stays; nothing is reported: the island shows its status.
    expect(toHtml(island.view())).toContain('Monday 2 November')
    expect(errors).toEqual([])
  })

  it('keeps an idempotency key for an action until a call of it is done, so trying again never orders twice', async () => {
    const data = islandOf([
      el('b', 'button', { type: 'button' }, [text('t', 'Pay')], { events: click([{ action: 'callRoute', plugin: 'shop', route: '/checkout', method: 'POST', idempotent: true, status: 'how' }]) })
    ], { how: { type: 'text', initial: lit('') } })
    const keys: (string | undefined)[] = []
    let fail = true
    const callRoute = vi.fn(async (_plugin: string, _route: string, options: { idempotencyKey?: string }) => {
      keys.push(options.idempotencyKey)
      if (fail) throw Object.assign(new Error('no'), { status: 503 })
      return null
    })
    const island = createIsland(data, { callRoute })
    await island.dispatch(0, 'click', { value: '', checked: false })
    fail = false
    await island.dispatch(0, 'click', { value: '', checked: false })
    await island.dispatch(0, 'click', { value: '', checked: false })
    // The failed try and the one after it share a key; once done, the next order is a new one.
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/)
    expect(keys[1]).toBe(keys[0])
    expect(keys[2]).not.toBe(keys[0])
  })

  it('repeats a GET call while its condition holds, for two minutes at most', async () => {
    const data = islandOf([
      el('p', 'p', {}, [text('t', bound('state.order.status ?? \'\''))], { events: [{ on: 'load', actions: [{ action: 'callRoute', plugin: 'shop', route: '/status', method: 'GET', result: 'order', repeat: { every: 2, while: ex('state.order.status == \'pending\'') } }] }] })
    ], { order: { type: 'answer', route: { plugin: 'shop', method: 'GET', route: '/status' }, initial: lit(null) } })
    const answers = ['pending', 'pending', 'paid']
    const callRoute = vi.fn(async () => ({ status: answers.shift() ?? 'paid' }))
    const waits: (() => void)[] = []
    const island = createIsland(data, { callRoute, schedule: run => void waits.push(run) })
    await island.start()
    while (waits.length) {
      waits.shift()!()
      await new Promise(resolve => setTimeout(resolve, 0))
    }
    expect(callRoute).toHaveBeenCalledTimes(3)
    expect(island.state().order).toEqual({ status: 'paid' })
    // Still pending after two minutes: it stops asking.
    vi.useFakeTimers()
    try {
      const pending = vi.fn(async () => ({ status: 'pending' }))
      const later: (() => void)[] = []
      const slow = createIsland(data, { callRoute: pending, schedule: run => void later.push(run) })
      await slow.start()
      for (let at = 0; at < 100 && later.length; at++) {
        vi.advanceTimersByTime(2000)
        later.shift()!()
        await vi.runAllTimersAsync()
      }
      expect(pending.mock.calls.length).toBeLessThanOrEqual(61)
      expect(later).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('calls a realtime repeating call again as soon as SHADE says it changed, skipping the scheduled one, and stops listening when done', async () => {
    const data = islandOf([
      el('p', 'p', {}, [text('t', bound('state.order.status ?? \'\''))], { events: [{ on: 'load', actions: [{ action: 'callRoute', plugin: 'shop', route: '/status', method: 'GET', query: { order: ex('\'o 1\'') }, result: 'order', repeat: { every: 30, while: ex('state.order.status == \'pending\''), realtime: true } }] }] })
    ], { order: { type: 'answer', route: { plugin: 'shop', method: 'GET', route: '/status' }, initial: lit(null) } })
    const answers = ['pending', 'pending', 'paid']
    const callRoute = vi.fn(async () => ({ status: answers.shift() ?? 'paid' }))
    const waits: (() => void)[] = []
    const addresses: string[] = []
    const changes: (() => void)[] = []
    const stop = vi.fn()
    const island = createIsland(data, {
      callRoute,
      schedule: run => void waits.push(run),
      listen: (address, changed) => {
        addresses.push(address)
        changes.push(changed)
        return stop
      }
    })
    await island.start()
    // One listener for the route at the address its call has, while it repeats.
    expect(addresses).toEqual(['/api/v1/account/shop/status?order=o+1'])
    changes[0]!()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(callRoute).toHaveBeenCalledTimes(2)
    expect(addresses).toHaveLength(1)
    // The call scheduled before the update is skipped; the one after it runs.
    waits.shift()!()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(callRoute).toHaveBeenCalledTimes(2)
    changes[0]!()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(callRoute).toHaveBeenCalledTimes(3)
    expect(island.state().order).toEqual({ status: 'paid' })
    expect(stop).toHaveBeenCalledTimes(1)
    // A call that fails stops listening too.
    const failing = createIsland(data, {
      callRoute: vi.fn().mockResolvedValueOnce({ status: 'pending' }).mockRejectedValue(Object.assign(new Error('busy'), { status: 429 })),
      schedule: () => {},
      listen: (_address, changed) => {
        changes.push(changed)
        return stop
      },
      onError: () => {}
    })
    await failing.start()
    changes.at(-1)!()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(stop).toHaveBeenCalledTimes(2)
  })

  it('keeps marked state in the browser and shares it with the page\'s other islands of that name', async () => {
    const kept = new Map<string, string>()
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }
    const state = { cart: { type: 'text', kept: true, initial: lit('') }, open: { type: 'boolean', initial: lit(false) } }
    const setter = islandOf([el('b', 'button', { type: 'button' }, [text('t', 'Add')], { events: click([{ action: 'setState', state: 'cart', value: ex('\'c-1\'') }, { action: 'toggleState', state: 'open' }]) })], state)
    const first = createIsland(setter, { storage })
    await first.start()
    await first.dispatch(0, 'click', { value: '', checked: false })
    expect(kept).toEqual(new Map([['shade.kept.cart', '"c-1"']]))
    // A page later: the island starts from what was kept once it is in the page (its first view is the server's).
    const next = createIsland({ ...setter, key: 'other' }, { storage })
    expect(next.state().cart).toBe('')
    await next.start()
    expect(next.state()).toMatchObject({ cart: 'c-1', open: false })
    // What was kept but doesn't fit is left alone.
    kept.set('shade.kept.cart', '42')
    const odd = createIsland({ ...setter, key: 'odd' }, { storage })
    await odd.start()
    expect(odd.state().cart).toBe('')
    // Without storage it lives as long as the page.
    const none = createIsland({ ...setter, key: 'none' }, { storage: null })
    await none.start()
    await none.dispatch(0, 'click', { value: '', checked: false })
    expect(none.state().cart).toBe('c-1')
  })

  it('keeps session state in session storage only, apart from the lasting kind, and shares it with the other islands of that name', async () => {
    const make = () => {
      const kept = new Map<string, string>()
      return { kept, storage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) } }
    }
    const local = make()
    const session = make()
    const state = { street: { type: 'text', kept: 'session', initial: lit('') }, cart: { type: 'text', kept: true, initial: lit('') } }
    const setter = islandOf([el('b', 'button', { type: 'button' }, [text('t', 'Fill')], { events: click([{ action: 'setState', state: 'street', value: ex('\'Voorbeeldstraat\'') }, { action: 'setState', state: 'cart', value: ex('\'c-1\'') }]) })], state)
    const first = createIsland(setter, { storage: local.storage, sessionStorage: session.storage })
    await first.start()
    await first.dispatch(0, 'click', { value: '', checked: false })
    expect(session.kept).toEqual(new Map([['shade.kept.street', '"Voorbeeldstraat"']]))
    expect(local.kept).toEqual(new Map([['shade.kept.cart', '"c-1"']]))
    // The next page starts from the session's value; a closed browser (empty session storage) starts empty.
    const next = createIsland({ ...setter, key: 'other' }, { storage: local.storage, sessionStorage: session.storage })
    await next.start()
    expect(next.state()).toMatchObject({ street: 'Voorbeeldstraat', cart: 'c-1' })
    const afterClose = createIsland({ ...setter, key: 'closed' }, { storage: local.storage, sessionStorage: make().storage })
    await afterClose.start()
    expect(afterClose.state()).toMatchObject({ street: '', cart: 'c-1' })
  })

  it('searches the site into a list of search results, repeated like any list; an empty query empties it (C5c)', async () => {
    const data = islandOf([
      el('i', 'input', { type: 'search' }, undefined, { events: [{ on: 'input', actions: [{ action: 'setState', state: 'query', value: ex('event.value') }] }] }),
      el('b', 'button', { type: 'button' }, [text('s', 'Search')], { events: click([{ action: 'searchSite', query: ex('state.query'), results: 'results' }]) }),
      el('ul', 'ul', {}, [{ id: 'e', type: 'each', source: bound('state.results'), item: 'result', key: ex('result.url'), children: [el('li', 'li', {}, [el('a', 'a', { href: bound('result.url') }, [text('t', bound('result.title'))]), text('x', bound('result.excerpt'))])] } as TreeNode])
    ], { query: { type: 'text', initial: lit('') }, results: { type: 'list', items: 'searchResult', initial: lit([]) } })
    const search = vi.fn(async (query: string) => Array.from({ length: 30 }, (_, at) => ({ title: `${query} ${at}`, url: `/p${at}`, excerpt: 'found <b>' })))
    const island = createIsland(data, { search })
    await island.dispatch(0, 'input', { value: '  rope ', checked: false })
    await island.dispatch(1, 'click', { value: '', checked: false })
    expect(search).toHaveBeenCalledWith('rope')
    expect(island.state().results).toHaveLength(20)
    expect(toHtml(island.view())).toContain('<li><a href="/p0">rope 0</a>found &lt;b&gt;</li>')
    await island.dispatch(0, 'input', { value: ' ', checked: false })
    await island.dispatch(1, 'click', { value: '', checked: false })
    expect(search).toHaveBeenCalledTimes(1)
    expect(island.state().results).toEqual([])
    // A result that isn't one is refused, as any value that doesn't fit the state.
    const errors: IslandError[] = []
    await createIsland(data, { search: async () => [{ title: 'x', url: '/x' }] as never, onError: error => errors.push(error) }).dispatch(1, 'click', { value: '', checked: false })
    expect(errors).toEqual([])
    const bad = createIsland(data, { search: async () => [{ title: 'x', url: '/x' }] as never, onError: error => errors.push(error) })
    await bad.dispatch(0, 'input', { value: 'x', checked: false })
    await bad.dispatch(1, 'click', { value: '', checked: false })
    expect(errors).toEqual([{ island: 'ci', place: 'searchSite', code: 'type' }])
  })

  it('copies a text to the clipboard, saying copied or failed in a text state', async () => {
    const data = islandOf([
      el('b', 'button', { type: 'button' }, [text('s', 'Copy')], { events: click([{ action: 'copyText', text: ex('"SHADE-" + state.code'), status: 'status' }, { action: 'setState', state: 'code', value: ex('"done"') }]) })
    ], { code: { type: 'text', initial: lit('42') }, status: { type: 'text', initial: lit('') } })
    const copied: string[] = []
    const island = createIsland(data, {
      copy: async (text) => {
        copied.push(text)
      }
    })
    await island.dispatch(0, 'click', { value: '', checked: false })
    expect(copied).toEqual(['SHADE-42'])
    expect(island.state()).toMatchObject({ status: 'copied', code: 'done' })
    // Refused: the status says so, and the actions after it don't run.
    const refused = createIsland(data, {
      copy: async () => {
        throw new Error('denied')
      }
    })
    await refused.dispatch(0, 'click', { value: '', checked: false })
    expect(refused.state()).toMatchObject({ status: 'failed', code: '42' })
  })

  it('binds a toggle button\'s aria-pressed to state', () => {
    const data = islandOf([el('b', 'button', { 'type': 'button', 'aria-pressed': bound('state.on') }, [text('s', 'Business')])], { on: { type: 'text', initial: lit('true') } })
    expect(toHtml(createIsland(data).view())).toBe('<button type="button" aria-pressed="true">Business</button>')
  })

  it('asks the page to play an interaction of its own tree, from the element whose action ran (C7)', async () => {
    const data = islandOf([el('b', 'button', { type: 'button' }, [text('t', 'Open')], { events: click([{ action: 'playInteraction', interaction: 'open' }]) })], {}, { treeId: 'page-1' })
    const asked: unknown[] = []
    const from = { closest: () => ({ dispatchEvent: (event: CustomEvent) => asked.push(event.detail) }) } as unknown as Element
    await createIsland(data).dispatch(0, 'click', { value: '', checked: false }, from)
    expect(asked).toEqual([{ interaction: 'open', tree: 'page-1', from }])
  })

  it('reads who is signed in on load and signs out, keeping who in an account state; a step that goes otherwise stops the actions after it', async () => {
    const data = islandOf([
      el('p', 'p', {}, [text('t', bound('state.status'))], { events: [{ on: 'load', actions: [{ action: 'account', step: 'session', status: 'status', account: 'account' }] }] }),
      el('b', 'button', { type: 'button' }, [text('u', 'Sign out')], { events: click([{ action: 'account', step: 'signOut', status: 'status', account: 'account' }, { action: 'toggleState', state: 'after' }]) })
    ], { status: { type: 'text', initial: lit('') }, account: { type: 'account', initial: lit(null) }, after: { type: 'boolean', initial: lit(false) } })
    const steps: string[] = []
    let next: { status: 'signedIn' | 'signedOut' | 'failed', account?: { name: string, email: string } | null } = { status: 'signedIn', account: { name: 'Ann', email: 'ann@example.org' } }
    const island = createIsland(data, { account: async (step, fields) => (steps.push(`${step} ${JSON.stringify(fields)}`), next) })
    await island.start()
    expect(island.state()).toMatchObject({ status: 'signedIn', account: { name: 'Ann', email: 'ann@example.org' } })
    expect(toHtml(island.view())).toContain('>signedIn</p>')
    next = { status: 'signedOut', account: null }
    await island.dispatch(1, 'click', { value: '', checked: false })
    expect(island.state()).toMatchObject({ status: 'signedOut', account: null, after: true })
    // Not as asked: its status says so, and the actions after it don't run.
    next = { status: 'failed' }
    await island.dispatch(1, 'click', { value: '', checked: false })
    expect(island.state()).toMatchObject({ status: 'failed', after: true })
    expect(steps).toEqual(['session {}', 'signOut {}', 'signOut {}'])
  })

  it('loads the account action\'s code only for a step; when it doesn\'t load, the step fails like any action and is tried again next time', async () => {
    const data = islandOf([
      el('b', 'button', { type: 'button' }, [text('u', 'Sign out')], { events: click([{ action: 'account', step: 'signOut', status: 'status' }, { action: 'toggleState', state: 'after' }]) })
    ], { status: { type: 'text', initial: lit('') }, after: { type: 'boolean', initial: lit(false) } })
    vi.resetModules()
    vi.doMock('../src/account', () => {
      throw new Error('offline')
    })
    try {
      const { createIsland: fresh } = await import('../src/island.ts')
      const errors: IslandError[] = []
      const island = fresh(data, { account: async () => ({ status: 'signedOut' }), onError: error => errors.push(error) })
      await island.dispatch(0, 'click', { value: '', checked: false })
      expect(errors).toEqual([{ island: data.key, place: 'account', code: 'failed' }])
      expect(island.state()).toMatchObject({ status: '', after: false })
      vi.doUnmock('../src/account')
      await island.dispatch(0, 'click', { value: '', checked: false })
      expect(island.state()).toMatchObject({ status: 'signedOut', after: true })
    } finally {
      vi.doUnmock('../src/account')
      vi.resetModules()
    }
  })

  it('carries the account steps to the browser only with text status and account state', () => {
    const button = (action: unknown) => [el('b', 'button', { type: 'button' }, [text('t', 'Go')], { events: click([action]) })]
    const states = { status: { type: 'text', initial: lit('') }, account: { type: 'account', initial: lit(null) }, open: { type: 'boolean', initial: lit(false) } }
    const data = islandOf(button({ action: 'account', step: 'signOut', status: 'status', account: 'account' }), states)
    expect(JSON.stringify(data.template)).toContain(JSON.stringify({ action: 'account', step: 'signOut', status: 'status', account: 'account' }))
    expect(data.types.account).toEqual({ type: 'account' })
    const refused = (action: unknown) => resolvePage({ tree: tree({ id: 'ci', type: 'island', render: 'client', state: states, children: button(action) } as TreeNode), locale: 'en' }).issues.map(issue => issue.reason)
    expect(refused({ action: 'account', step: 'signOut', status: 'open' })).toContain('There is no text state open')
    expect(refused({ action: 'account', step: 'signOut', status: 'status', account: 'status' })).toContain('There is no account state status')
    expect(refused({ action: 'setState', state: 'account', value: ex('null') })).toContain('account keeps who is signed in')
  })

  it('runs load events once', async () => {
    const data = islandOf([el('p', 'p', {}, [text('t', bound('state.ready ? \'Ready\' : \'Waiting\''))], { events: [{ on: 'load', actions: [{ action: 'toggleState', state: 'ready' }] }] })], { ready: { type: 'boolean', initial: lit(false) } })
    const island = createIsland(data)
    await island.start()
    await island.start()
    expect(toHtml(island.view())).toBe('<p data-shade-on="0">Ready</p>')
  })

  it('loops over list state with keys, and shows the empty branch', async () => {
    const data = islandOf([
      el('ul', 'ul', {}, [{ id: 'e', type: 'each', source: bound('state.tags'), item: 'tag', index: 'position', key: ex('tag'), children: [el('li', 'li', {}, [text('t', bound('formatNumber(position + 1) + \'. \' + tag'))])], empty: [el('n', 'li', {}, [text('n', 'None')])] } as TreeNode]),
      el('b', 'button', { type: 'button' }, [text('c', 'Clear')], { events: click([{ action: 'setState', state: 'tags', value: ex('slice(state.tags, 0, 0)') }]) })
    ], { tags: { type: 'list', items: 'text', initial: lit(['a', 'b']) } })
    const island = createIsland(data)
    const view = island.view()
    expect(toHtml(view)).toBe('<ul><li>1. a</li><li>2. b</li></ul><button type="button" data-shade-on="0">Clear</button>')
    expect((view[0] as { children: { key?: string }[] }).children.map(child => child.key)).toEqual(['a', 'b'])
    await island.dispatch(0, 'click', { value: '', checked: false })
    expect(toHtml(island.view())).toContain('<ul><li>None</li></ul>')
  })

  it('gives a component in a live loop its live properties, and its slot content the scope around the instance', () => {
    const badge: LibraryComponent = {
      interface: { props: { label: { type: 'text', translatable: false }, tone: { type: 'text', translatable: false } }, slots: { extra: {} } },
      tree: tree(el('s', 'span', {}, [text('l', bound('props.label + \' (\' + props.tone + \')\'')), { id: 'x', type: 'slot', name: 'extra' } as TreeNode]))
    }
    const data = islandOf([{
      id: 'e',
      type: 'each',
      source: bound('state.tags'),
      item: 'tag',
      key: ex('tag'),
      children: [{ id: 'b', type: 'component', component: 'badge', props: { label: bound('upper(tag)'), tone: lit('calm') }, slots: { extra: [text('t', bound('\'/\' + tag'))] } } as TreeNode]
    } as TreeNode], { tags: { type: 'list', items: 'text', initial: lit(['a', 'b']) } }, { components: { badge } })
    expect(toHtml(createIsland(data).view())).toBe('<span>A (calm)/a</span><span>B (calm)/b</span>')
  })

  it('never writes an event handler attribute, even from island data that was tampered with', () => {
    const forged: ClientIslandData = {
      key: 'x',
      locale: 'en',
      state: { to: 'alert(1)' },
      types: { to: { type: 'text' } },
      template: [{
        kind: 'element',
        tag: 'a',
        attributes: { onclick: 'alert(1)', href: '/ok' },
        live: [{ name: 'onmouseover', spec: { kind: 'string' }, value: { live: ex('state.to') } }],
        children: [{ kind: 'text', text: 'x' }]
      }]
    }
    expect(toHtml(createIsland(forged, { onError: () => {} }).view())).toBe('<a href="/ok">x</a>')
  })

  it('sends a form with a challenge after solving the plugin proof of work, and fails without sending when it cannot', async () => {
    class FakeForm {
      elements = { namedItem: () => null, [Symbol.iterator]: function* () {} }
      reportValidity = () => true
      reset = vi.fn()
    }
    vi.stubGlobal('HTMLFormElement', FakeForm)
    vi.stubGlobal('HTMLInputElement', FakeForm)
    try {
      const data = islandOf([el('f', 'form', {}, [el('b', 'button', { type: 'submit' }, [text('s', 'Send')])], { events: [{ on: 'submit', actions: [{ action: 'callRoute', plugin: 'forms', route: '/send', method: 'POST', form: true, challenge: true, status: 'status' }] }] })], { status: { type: 'text', initial: lit('') } })
      const element = { closest: () => new FakeForm() } as unknown as Element
      const given = { algorithm: 'SHA-256', challenge: 'abc', salt: 's', signature: 'sig' }
      const callRoute = vi.fn(async (_plugin: string, route: string) => (route === '/challenge' ? given : null))
      const solveChallenge = vi.fn(async () => 'answer-base64')
      const island = createIsland(data, { callRoute, solveChallenge })
      await island.dispatch(0, 'submit', { value: '', checked: false }, element)
      expect(callRoute).toHaveBeenNthCalledWith(1, 'forms', '/challenge', { method: 'GET', baseUrl: '' })
      expect(solveChallenge).toHaveBeenCalledWith(given)
      expect(callRoute).toHaveBeenNthCalledWith(2, 'forms', '/send', expect.objectContaining({ method: 'POST', body: expect.objectContaining({ altcha: 'answer-base64' }) }))
      expect(island.state().status).toBe('done')

      // A challenge that can't be fetched, or solved, sends nothing.
      const unreachable = vi.fn(() => Promise.reject(Object.assign(new Error('down'), { status: 503 })))
      const failing = createIsland(data, { callRoute: unreachable, solveChallenge })
      await failing.dispatch(0, 'submit', { value: '', checked: false }, element)
      expect(failing.state().status).toBe('failed')
      expect(unreachable).toHaveBeenCalledTimes(1)
      const unsolvable = createIsland(data, { callRoute, solveChallenge: () => Promise.reject(new Error('too large')) })
      callRoute.mockClear()
      await unsolvable.dispatch(0, 'submit', { value: '', checked: false }, element)
      expect(unsolvable.state().status).toBe('failed')
      expect(callRoute).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('sends a form with a route call once at a time: a second send while the first is on its way does nothing', async () => {
    class FakeForm {
      elements = { namedItem: () => null, [Symbol.iterator]: function* () {} }
      reportValidity = () => true
      reset = vi.fn()
    }
    vi.stubGlobal('HTMLFormElement', FakeForm)
    vi.stubGlobal('HTMLInputElement', FakeForm)
    try {
      const data = islandOf([el('f', 'form', {}, [el('b', 'button', { type: 'submit' }, [text('s', 'Send')])], { events: [{ on: 'submit', actions: [{ action: 'callRoute', plugin: 'forms', route: '/send', method: 'POST', form: true, status: 'status' }] }] })], { status: { type: 'text', initial: lit('') } })
      const form = new FakeForm()
      const element = { closest: () => form } as unknown as Element
      let finish: (answer: null) => void = () => {}
      const callRoute = vi.fn(() => new Promise<null>((resolve) => {
        finish = resolve
      }))
      const island = createIsland(data, { callRoute })
      const first = island.dispatch(0, 'submit', { value: '', checked: false }, element)
      await island.dispatch(0, 'submit', { value: '', checked: false }, element)
      expect(callRoute).toHaveBeenCalledTimes(1)
      finish(null)
      await first
      expect(island.state().status).toBe('done')
      // Settled: the form can be sent again.
      const again = island.dispatch(0, 'submit', { value: '', checked: false }, element)
      expect(callRoute).toHaveBeenCalledTimes(2)
      finish(null)
      await again
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('stops: clears its waiting route call, stops listening to realtime updates and ignores a call still on its way', async () => {
    const data = islandOf([
      el('p', 'p', {}, [text('t', bound('state.order.status ?? \'\''))], { events: [{ on: 'load', actions: [{ action: 'callRoute', plugin: 'shop', route: '/status', method: 'GET', result: 'order', repeat: { every: 30, while: ex('state.order.status == \'pending\''), realtime: true } }] }] })
    ], { order: { type: 'answer', route: { plugin: 'shop', method: 'GET', route: '/status' }, initial: lit(null) } })
    vi.useFakeTimers()
    try {
      const callRoute = vi.fn(async () => ({ status: 'pending' }))
      const stopListening = vi.fn()
      const island = createIsland(data, { callRoute, listen: () => stopListening })
      await island.start()
      expect(vi.getTimerCount()).toBe(1)
      island.stop()
      expect(vi.getTimerCount()).toBe(0)
      expect(stopListening).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(callRoute).toHaveBeenCalledTimes(1)
      // A call on its way when it stops changes nothing and schedules nothing.
      let answer: (value: unknown) => void = () => {}
      const slow = createIsland(data, { callRoute: () => new Promise((resolve) => {
        answer = resolve
      }), listen: () => stopListening })
      const starting = slow.start()
      slow.stop()
      answer({ status: 'pending' })
      await starting
      expect(slow.state().order).toBeNull()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})
