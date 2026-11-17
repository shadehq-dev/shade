import { t } from '@shadestack/expressions'
import { describe, expect, it } from 'vitest'
import { diffTrees } from '../src/diff.ts'
import { MAX_ACTIONS, MAX_LOAD_INTERACTION_MS, type Action, type EventHandler } from '../src/events.ts'
import { createExpressionChecker } from '../src/expression.ts'
import type { ElementNode, IslandNode, StateDeclaration, TreeNode } from '../src/nodes.ts'
import { insertNode, moveNode, TreeOperationError } from '../src/operations.ts'
import { el, ex, lit, text, tree } from './testing/helpers.ts'
import { validateTree, type IssueCode, type ValidateTreeOptions } from '../src/validate.ts'

/*
 * Events and actions (decision 0014): only inside client islands, only on elements that answer them, naming only the
 * island's state, its forms, visitor routes and interactions that exist. Each check is proven to refuse here.
 */

const expressions = createExpressionChecker({
  entry: t.object({ title: t.text, slug: t.text, count: t.number, subtitle: t.optional(t.text), website: t.url, numbers: t.list(t.number), items: t.list(t.object({ id: t.number })) }),
  sources: () => t.object({ id: t.number })
})
const options: ValidateTreeOptions = {
  expressions,
  visitorRoutes: (plugin, method, route) => plugin === 'wishlist' && (method === 'POST' || method === 'GET') && route === '/items' ? { answer: method === 'GET' ? t.object({ count: t.number, items: t.list(t.object({ name: t.text })) }) : undefined } : undefined,
  interactions: id => id === 'reveal'
}

const STATE: Record<string, StateDeclaration> = {
  open: { type: 'boolean', initial: lit(false) },
  query: { type: 'text', initial: lit('') },
  count: { type: 'number', initial: lit(0) },
  tags: { type: 'list', items: 'text', initial: lit(['a']) },
  results: { type: 'list', items: 'searchResult', initial: lit([]) }
}

const CONTACT = '0b4f6a52-6d2c-4f43-9f5e-3d1f9b7d2a11'
const forms: ValidateTreeOptions['forms'] = id => id === CONTACT ? { fields: [{ name: 'f0', required: true }, { name: 'f1', required: false }], consent: true } : undefined

const client = (children: TreeNode[], state = STATE): IslandNode => ({ id: 'island', type: 'island', render: 'client', state, children })
const on = (event: EventHandler['on'], ...actions: Action[]): EventHandler => ({ on: event, actions })
const button = (...events: EventHandler[]): ElementNode => ({ ...el('button', { type: 'button' }, [text('Go')]), events })

function issues(nodes: TreeNode[], extra: ValidateTreeOptions = {}) {
  const result = validateTree(tree(...nodes), { ...options, ...extra })
  return result.ok ? [] : result.issues
}
const codes = (nodes: TreeNode[], extra: ValidateTreeOptions = {}): IssueCode[] => issues(nodes, extra).map(issue => issue.code)

describe('events: where they stand', () => {
  it('are accepted on elements inside a client island', () => {
    expect(codes([client([button(on('click', { action: 'toggleState', state: 'open' }))])])).toEqual([])
    expect(codes([client([el('div', {}, [el('p', {}, [button(on('click', { action: 'toggleState', state: 'open' }))])])])])).toEqual([])
  })

  it('are refused outside an island and inside a server island: they run in the browser, on a client island\'s state', () => {
    const clicking = button(on('click', { action: 'toggleState', state: 'open' }))
    expect(codes([clicking])).toEqual(['event'])
    expect(codes([{ id: 's', type: 'island', render: 'server', children: [clicking] }])).toEqual(['event'])
    expect(issues([clicking])[0]?.message).toMatch(/run only inside a client island/)
  })

  it('are refused on elements that don\'t answer them, so an action never hangs on a div', () => {
    const div: ElementNode = { ...el('div', {}, [text('x')]), events: [on('click', { action: 'toggleState', state: 'open' })] }
    expect(codes([client([div])])).toEqual(['event'])
    expect(issues([client([div])])[0]?.message).toMatch(/<div> does not answer click/)
    const form: ElementNode = { ...el('form', { id: 'f' }, [text('x')]), events: [on('submit', { action: 'toggleState', state: 'open' })] }
    expect(codes([client([form])])).toEqual([])
    const span: ElementNode = { ...el('span', {}, [text('x')]), events: [on('load', { action: 'toggleState', state: 'open' })] }
    expect(codes([client([span])])).toEqual([])
    const input: ElementNode = { ...el('input', { 'type': 'text', 'aria-label': { en: 'Search' } }), events: [on('submit', { action: 'toggleState', state: 'open' })] }
    expect(codes([client([input])])).toEqual(['event'])
  })

  it('are refused by the tree operations outside a client island, so the editor offers what the API accepts', () => {
    const clicking = button(on('click', { action: 'toggleState', state: 'open' }))
    const page = tree(client([]), el('section'))
    expect(insertNode(page, clicking, { parentId: 'island', index: 0 }).nodes[0]).toMatchObject({ children: [clicking] })
    const refused = (run: () => unknown) => {
      try {
        run()
        return null
      } catch (error) {
        return error instanceof TreeOperationError ? error.code : error
      }
    }
    expect(refused(() => insertNode(page, clicking, { parentId: null, index: 0 }))).toBe('event')
    const inIsland = insertNode(page, el('div', {}, [clicking], 'wrap'), { parentId: 'island', index: 0 })
    expect(refused(() => moveNode(inIsland, 'wrap', { parentId: null, index: 0 }))).toBe('event')
  })

  it('never allow an on* attribute, whatever the island', () => {
    expect(codes([client([el('button', { onclick: 'alert(1)' }, [text('x')])])])).toEqual(['event-attribute'])
  })

  it('list each event once, narrow only a keydown to a key, and keep to the limits', () => {
    const twice = button(on('click', { action: 'toggleState', state: 'open' }), on('click', { action: 'setState', state: 'count', value: ex('1') }))
    expect(codes([client([twice])])).toEqual(['event'])
    const keys: ElementNode = { ...el('input', { 'type': 'text', 'aria-label': { en: 'Search' } }), events: [{ on: 'keydown', key: 'Enter', actions: [{ action: 'toggleState', state: 'open' }] }, { on: 'keydown', key: 'Escape', actions: [{ action: 'toggleState', state: 'open' }] }] }
    expect(codes([client([keys])])).toEqual([])
    expect(codes([client([button({ on: 'click', key: 'Enter', actions: [{ action: 'toggleState', state: 'open' }] })])])).toEqual(['structure'])
    expect(codes([client([button({ on: 'click', actions: [] })])])).toEqual(['structure'])
    expect(codes([client([button({ on: 'hover' as 'click', actions: [{ action: 'toggleState', state: 'open' }] })])])).toEqual(['structure'])
    const many = Array.from({ length: 17 }, (): Action => ({ action: 'toggleState', state: 'open' }))
    expect(codes([client([button(on('click', ...many))])])).toEqual(['structure'])
  })
})

describe('actions', () => {
  it('setState names declared state and gives a value of its type, reading the island\'s scope and the event', () => {
    expect(codes([client([button(on('click', { action: 'setState', state: 'count', value: ex('state.count + 1') }))])])).toEqual([])
    expect(codes([client([el('input', { 'type': 'text', 'aria-label': { en: 'Search' } })].map(node => ({ ...node, events: [on('input', { action: 'setState', state: 'query', value: ex('trim(event.value)') })] })))])).toEqual([])
    expect(codes([client([button(on('click', { action: 'setState', state: 'missing', value: ex('1') }))])])).toEqual(['action'])
    const wrong = issues([client([button(on('click', { action: 'setState', state: 'count', value: ex('entry.title') }))])])
    expect(wrong).toMatchObject([{ code: 'expression', path: 'nodes.0.children.0.events.0.actions.0.value', message: 'A number is needed here, not text' }])
    expect(codes([client([button(on('click', { action: 'setState', state: 'tags', value: ex('slice(state.tags, 1)') }))])])).toEqual([])
    expect(codes([client([button(on('click', { action: 'setState', state: 'open', value: ex('visitor.loggedIn') }))])])).toEqual(['expression'])
  })

  it('setState keeps exactly the state\'s type: never nothing, a list\'s items of its type, never a data source', () => {
    const set = (state: string, formula: string) => issues([client([button(on('click', { action: 'setState', state, value: ex(formula) }))], { ...STATE, numbers: { type: 'list', items: 'number', initial: lit([1]) } })])
    // Nothing, where every other expression reads the state as text that is there.
    expect(set('query', 'null')).toMatchObject([{ code: 'expression', message: expect.stringMatching(/Text or a URL is needed here, not nothing/) }])
    expect(set('query', 'entry.subtitle')).toMatchObject([{ code: 'expression', message: expect.stringMatching(/may be nothing/) }])
    expect(set('query', 'entry.subtitle ?? \'\'')).toEqual([])
    expect(set('query', 'entry.website')).toEqual([])
    // A list of records, or of text, where a list of numbers is kept.
    expect(set('numbers', 'entry.items')).toMatchObject([{ code: 'expression', path: 'nodes.0.children.0.events.0.actions.0.value', message: 'A list of numbers is kept here, not a list of records' }])
    expect(set('numbers', 'state.tags')).toMatchObject([{ code: 'expression', message: 'A list of numbers is kept here, not a list of text' }])
    expect(set('numbers', 'entry.numbers')).toEqual([])
    expect(set('numbers', 'slice(state.numbers, 1)')).toEqual([])
    expect(set('tags', 'entry.numbers')).toMatchObject([{ code: 'expression' }])
    // A data source is fetched by the renderer, never kept in state.
    const withSource = createExpressionChecker({ entry: t.object({ feed: t.source(t.number) }) })
    expect(codes([client([button(on('click', { action: 'setState', state: 'numbers', value: ex('entry.feed') }))], { numbers: { type: 'list', items: 'number', initial: lit([1]) } })], { expressions: withSource })).toEqual(['expression'])
  })

  it('reads event only in actions', () => {
    expect(issues([client([el('p', {}, [text({ kind: 'binding', expression: ex('event.value') })])])])).toMatchObject([{ code: 'expression', message: 'event is only available in the actions of an event' }])
  })

  it('toggleState turns on/off state only', () => {
    expect(codes([client([button(on('click', { action: 'toggleState', state: 'query' }))])])).toEqual(['action'])
    expect(codes([client([button(on('click', { action: 'toggleState', state: 'nope' }))])])).toEqual(['action'])
  })

  it('navigate goes through the link scheme allow-list, written or bound', () => {
    expect(codes([client([button(on('click', { action: 'navigate', to: lit('/thanks') }))])])).toEqual([])
    expect(codes([client([button(on('click', { action: 'navigate', to: lit('https://example.com/x') }))])])).toEqual([])
    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'java\tscript:alert(1)', '//evil.example', '/\\evil']) {
      expect(codes([client([button(on('click', { action: 'navigate', to: lit(url) }))])]), url).toEqual(['structure'])
    }
    expect(codes([client([button(on('click', { action: 'navigate', to: { kind: 'binding', expression: ex('\'/shop/\' + entry.slug') } }))])])).toEqual([])
    expect(codes([client([button(on('click', { action: 'navigate', to: { kind: 'binding', expression: ex('entry.count') } }))])])).toEqual(['expression'])
  })

  it('navigate refuses a bound target that may be nothing, and a known bound URL off the allow-list', () => {
    const go = (formula: string) => issues([client([button(on('click', { action: 'navigate', to: { kind: 'binding', expression: ex(formula) } }))])])
    expect(go('entry.subtitle')).toMatchObject([{ code: 'expression', message: expect.stringMatching(/may be nothing/) }])
    expect(go('entry.website')).toEqual([])
    expect(go('\'javascript:alert(1)\'')).toMatchObject([{ code: 'expression', path: 'nodes.0.children.0.events.0.actions.0.to.expression', message: expect.stringMatching(/javascript: are not allowed/) }])
    expect(go('entry.count > 1 ? \'/a\' : \'JavaScript:alert(1)\'')).toMatchObject([{ path: 'nodes.0.children.0.events.0.actions.0.to.expression.else' }])
    expect(go('\'javascript:\' + entry.slug')).toMatchObject([{ path: 'nodes.0.children.0.events.0.actions.0.to.expression.left' }])
    expect(go('\'data:text/html,\' + entry.slug')).toMatchObject([{ code: 'expression' }])
    expect(go('entry.subtitle ?? \'vbscript:x\'')).toMatchObject([{ code: 'expression', path: 'nodes.0.children.0.events.0.actions.0.to.expression.right' }])
  })

  it('load runs only what changes the island or reads: no redirect, form or changing route call no visitor started', () => {
    const loading = (...actions: Action[]): ElementNode => ({ ...el('span', {}, [text('x')]), events: [on('load', ...actions)] })
    const form = el('form', { id: 'signup' }, [el('button', { type: 'submit' }, [text('Send')])])
    const call = (method: 'GET' | 'POST'): Action => ({ action: 'callRoute', plugin: 'wishlist', route: '/items', method })
    expect(codes([client([loading({ action: 'setState', state: 'count', value: ex('1') }, { action: 'toggleState', state: 'open' }, { action: 'playInteraction', interaction: 'reveal' }, call('GET'))])])).toEqual([])
    expect(issues([client([loading(call('POST'))])])).toMatchObject([{ code: 'action', path: 'nodes.0.children.0.events.0.actions.0', message: expect.stringMatching(/a POST route call can't run on load/) }])
    expect(codes([client([loading({ action: 'navigate', to: lit('https://example.com') })])])).toEqual(['action'])
    expect(codes([client([form, loading({ action: 'submitForm', form: 'signup' })])])).toEqual(['action'])
    // The same actions on a click, which the visitor starts, are fine.
    expect(codes([client([form, button(on('click', { action: 'submitForm', form: 'signup' }, { action: 'navigate', to: lit('https://example.com') }, call('POST')))])])).toEqual([])
  })

  it('submitForm names a form of the island by its id', () => {
    const form = el('form', { id: 'signup' }, [el('button', { type: 'submit' }, [text('Send')])])
    expect(codes([client([form, button(on('click', { action: 'submitForm', form: 'signup' }))])])).toEqual([])
    expect(codes([client([form, button(on('click', { action: 'submitForm', form: 'other' }))])])).toEqual(['action'])
    expect(codes([el('form', { id: 'outside' }), client([button(on('click', { action: 'submitForm', form: 'outside' }))])])).toEqual(['action'])
  })

  it('sendForm sends the form it stands on or names to a published form, its controls named for that form\'s fields', () => {
    const send = (extra: Partial<Extract<Action, { action: 'sendForm' }>> = {}): Action => ({ action: 'sendForm', to: CONTACT, status: 'query', ...extra })
    const controls = () => [
      el('input', { name: 'f0', required: true }),
      el('textarea', { name: 'f1' }),
      el('input', { name: 'website', type: 'text' }),
      el('label', {}, [el('input', { type: 'checkbox', name: 'consent' }), text('Yes')]),
      el('button', { type: 'submit' }, [text('Send')])
    ]
    const form = (children = controls(), events?: EventHandler[], attributes = {}): ElementNode => ({ ...el('form', attributes, children), ...(events ? { events } : {}) })
    expect(codes([client([form(controls(), [on('submit', send())])])], { forms })).toEqual([])
    // On a button inside the form, or naming the form by its id from elsewhere in the island.
    expect(codes([client([form([...controls(), button(on('click', send()))])])], { forms })).toEqual([])
    expect(codes([client([form(controls(), undefined, { id: 'contact' }), button(on('click', send({ form: 'contact' })))])], { forms })).toEqual([])
    // No form to send: a button outside one, or a form id the island hasn't.
    expect(issues([client([form(), button(on('click', send()))])], { forms })[0]?.message).toMatch(/needs the form/)
    expect(codes([client([form(), button(on('click', send({ form: 'other' })))])], { forms })).toEqual(['action'])
    // The form's fields: none it hasn't, every required one, and its consent box.
    expect(issues([client([form([...controls(), el('input', { name: 'f9' })], [on('submit', send())])])], { forms })[0]?.message).toBe('The form has no field f9')
    expect(issues([client([form(controls().slice(1), [on('submit', send())])])], { forms })[0]?.message).toBe('The form needs its field f0')
    expect(issues([client([form(controls().filter((_, at) => at !== 3), [on('submit', send())])])], { forms })[0]?.message).toMatch(/needs a consent checkbox/)
    // A published form that exists, an outcome in text state; deny by default without the forms.
    expect(issues([client([form(controls(), [on('submit', send({ to: '11111111-2222-4333-8444-555555555555' }))])])], { forms })[0]?.message).toBe('There is no published form with this id')
    expect(codes([client([form(controls(), [on('submit', send({ status: 'open' }))])])], { forms })).toEqual(['action'])
    expect(codes([client([form(controls(), [on('submit', send({ status: 'missing' }))])])], { forms })).toEqual(['action'])
    expect(codes([client([form(controls(), [on('submit', send())])])])).toEqual(['action'])
    expect(codes([client([form(controls(), [on('submit', send({ to: 'contact' }))])])], { forms })).toEqual(['structure'])
    // Never on load: no visitor sent it.
    expect(codes([client([form([...controls(), button(on('load', send()))])])], { forms })).toEqual(['action'])
  })

  it('account reads who is signed in on load, and changes the account only from a form a visitor sends with its fields', () => {
    const state: Record<string, StateDeclaration> = { ...STATE, user: { type: 'account', initial: lit(null) } }
    const account = (step: Extract<Action, { action: 'account' }>['step'], extra: Partial<Extract<Action, { action: 'account' }>> = {}): Action => ({ action: 'account', step, status: 'query', ...extra })
    const signIn = (children = [el('input', { name: 'email', type: 'email' }), el('input', { name: 'password', type: 'password' }), el('button', { type: 'submit' }, [text('Sign in')])], events = [on('submit', account('signIn', { user: 'user' }))]): ElementNode => ({ ...el('form', {}, children), events })
    // Reading the account on load, into who is signed in; signing in from its form.
    expect(codes([client([el('div', {}, [button(on('load', account('session', { user: 'user' })))]), signIn()], state)])).toEqual([])
    // The form needs its fields, by name; a step without fields takes no form.
    expect(issues([client([signIn([el('input', { name: 'email' })])], state)])[0]?.message).toBe('The account step signIn needs a control named password in its form')
    expect(issues([client([button(on('click', account('signIn')))], state)])[0]?.message).toMatch(/sends a form/)
    expect(issues([client([el('form', { id: 'f' }, []), button(on('click', account('signOut', { form: 'f' })))], state)])[0]?.message).toBe('The account step signOut sends no form')
    // Its status is text; who is signed in goes in an account state, which only the account action changes and which starts as nothing.
    expect(codes([client([button(on('click', account('signOut', { status: 'open' })))], state)])).toEqual(['action'])
    expect(codes([client([button(on('click', account('signOut', { user: 'query' })))], state)])).toEqual(['action'])
    expect(codes([client([button(on('click', { action: 'setState', state: 'user', value: ex('null') }))], state)])).toEqual(['action'])
    expect(codes([client([button(on('click', account('signOut')))], { ...state, user: { type: 'account', initial: lit({ name: 'Ann' }) } })])).toEqual(['state'])
    // Nothing but reading runs on load: no visitor asked to sign out or delete.
    expect(codes([client([button(on('load', account('signOut')))], state)])).toEqual(['action'])
    expect(codes([client([button(on('load', account('downloadData')))], state)])).toEqual(['action'])
    // Only the fixed steps.
    expect(codes([client([button(on('click', { action: 'account', step: 'changeEmail', status: 'query' } as never))], state)])).toEqual(['structure'])
  })

  it('keeps a password field for the account action: in a form of an interactive part, read by nothing else', () => {
    const password = (events?: EventHandler[]): ElementNode => ({ ...el('input', { name: 'password', type: 'password' }), ...(events ? { events } : {}) })
    // Outside a client island, or in one but outside a form: refused.
    expect(codes([el('form', {}, [password()])])).toEqual(['password'])
    expect(codes([client([el('div', {}, [password()])])])).toEqual(['password'])
    expect(codes([client([el('form', {}, [password()])])])).toEqual([])
    // No event of its own: a formula could copy what was typed into state, and a route call send it.
    expect(codes([client([el('form', {}, [password([on('input', { action: 'setState', state: 'query', value: ex('event.value') })])])])])).toEqual(['password'])
    // Sending its form anywhere else: refused.
    const sendTo = (action: Action): ElementNode => ({ ...el('form', {}, [password(), el('input', { name: 'f0' })]), events: [on('submit', action)] })
    expect(codes([client([sendTo({ action: 'sendForm', to: CONTACT, status: 'query' })])], { forms: id => id === CONTACT ? { fields: [{ name: 'f0', required: false }, { name: 'password', required: false }], consent: false } : undefined })).toEqual(['password'])
    expect(codes([client([sendTo({ action: 'callRoute', plugin: 'wishlist', route: '/items', method: 'POST', form: true })])])).toEqual(['password'])
  })

  it('searchSite puts what a query finds in a list of search results, also on load', () => {
    const search = (results = 'results', query = ex('state.query')): Action => ({ action: 'searchSite', query, results })
    expect(codes([client([button(on('click', search()))])])).toEqual([])
    expect(codes([client([button(on('load', search()))])])).toEqual([])
    expect(codes([client([button(on('click', search('tags')))])])).toEqual(['action'])
    expect(codes([client([button(on('click', search('missing')))])])).toEqual(['action'])
    expect(codes([client([button(on('click', search('results', ex('state.count'))))])])).toEqual(['expression'])
  })

  it('copyText copies a text on a visitor\'s gesture, how it went in a text state, never on load', () => {
    const copy = (status?: string, text = ex('state.query')): Action => ({ action: 'copyText', text, ...(status ? { status } : {}) })
    expect(codes([client([button(on('click', copy()))])])).toEqual([])
    expect(codes([client([button(on('click', copy('query')))])])).toEqual([])
    expect(codes([client([button(on('load', copy()))])])).toEqual(['action'])
    expect(codes([client([button(on('click', copy('count')))])])).toEqual(['action'])
    expect(codes([client([button(on('click', copy('missing')))])])).toEqual(['action'])
  })

  it('callRoute calls a plugin\'s visitor route that exists, sending checked data, and never leaves the plugin\'s routes', () => {
    const call = (route: string, extra: Partial<Extract<Action, { action: 'callRoute' }>> = {}): Action => ({ action: 'callRoute', plugin: 'wishlist', route, method: 'POST', ...extra })
    expect(codes([client([button(on('click', call('/items', { body: { slug: ex('entry.slug'), tags: ex('state.tags') } })))])])).toEqual([])
    expect(codes([client([button(on('click', call('/other')))])])).toEqual(['action'])
    expect(codes([client([button(on('click', call('/items', { method: 'DELETE' })))])])).toEqual(['action'])
    // Deny by default: without the plugins' routes, no call is saved.
    expect(codes([client([button(on('click', call('/items')))])], { visitorRoutes: undefined })).toEqual(['action'])
    for (const route of ['/../auth/sign-out', '/items/..', '/items?x=1', '/items#x', '/items\\..\\auth', '/items%5c', 'items', '/items/%2e%2e']) {
      expect(codes([client([button(on('click', call(route)))])]), route).toEqual(['structure'])
    }
    expect(codes([client([button(on('click', { ...call('/items'), plugin: '../auth' } as Action))])])).toEqual(['structure'])
    expect(codes([client([button(on('click', call('/items', { body: { slug: ex('entry.missing') } })))])])).toEqual(['expression'])
    expect(codes([client([button(on('click', call('/items', { body: { constructor: ex('1') } })))])])).toEqual(['structure'])
  })

  it('callRoute sends checked values in the address, keeps the answer of its own route, and says how it went in text', () => {
    const answered: StateDeclaration = { type: 'answer', route: { plugin: 'wishlist', method: 'GET', route: '/items' }, initial: lit(null) }
    const state = { ...STATE, wishlist: answered, how: { type: 'text', initial: lit('') } } satisfies Record<string, StateDeclaration>
    const get = (extra: Partial<Extract<Action, { action: 'callRoute' }>> = {}): Action => ({ action: 'callRoute', plugin: 'wishlist', route: '/items', method: 'GET', ...extra })
    const loading = (...actions: Action[]) => button(on('click', ...actions))
    expect(codes([client([loading(get({ query: { page: ex('state.count') }, result: 'wishlist', status: 'how' }))], state)])).toEqual([])
    // Bindings into the answer are typed by what the route declares, and it may be nothing before the route answers.
    const shown: TreeNode = { id: 'shown', type: 'text', value: { kind: 'binding', expression: ex('formatNumber(state.wishlist.count ?? 0)') } }
    expect(codes([client([shown], state)])).toEqual([])
    const wrong: TreeNode = { id: 'wrong', type: 'text', value: { kind: 'binding', expression: ex('state.wishlist.missing') } }
    expect(codes([client([wrong], state)])).toEqual(['expression'])
    expect(codes([client([loading(get({ query: { page: ex('entry.missing') } }))], state)])).toEqual(['expression'])
    // The answer goes only in a state that keeps that route's answer; the status only in text.
    expect(codes([client([loading(get({ result: 'query' }))], state)])).toEqual(['action'])
    expect(codes([client([loading(get({ method: 'POST', result: 'wishlist' }))], state)])).toEqual(['action'])
    expect(codes([client([loading(get({ status: 'count' }))], state)])).toEqual(['action'])
    expect(codes([client([loading(get({ result: 'missing' }))], state)])).toEqual(['action'])
    // Only calling the route changes its answer.
    expect(codes([client([loading({ action: 'setState', state: 'wishlist', value: ex('null') })], state)])).toEqual(['action'])
  })

  it('callRoute sends a form it stands on, or names, as sendForm does, and never with GET or DELETE', () => {
    const post = (extra: Partial<Extract<Action, { action: 'callRoute' }>> = {}): Action => ({ action: 'callRoute', plugin: 'wishlist', route: '/items', method: 'POST', form: true, ...extra })
    const form = (children: TreeNode[], attributes = {}, events?: EventHandler[]): ElementNode => ({ ...el('form', attributes, children), ...(events ? { events } : {}) })
    const fields = () => [el('input', { name: 'wish' }), el('button', { type: 'submit' }, [text('Send')])]
    expect(codes([client([form(fields(), {}, [on('submit', post())])])])).toEqual([])
    expect(codes([client([form(fields(), { id: 'wish' }), button(on('click', post({ form: 'wish' })))])])).toEqual([])
    expect(issues([client([form(fields()), button(on('click', post()))])])[0]?.message).toMatch(/needs the form/)
    expect(codes([client([form(fields()), button(on('click', post({ form: 'other' })))])])).toEqual(['action'])
    expect(issues([client([form(fields(), {}, [on('submit', post({ method: 'GET' }))])])])[0]?.message).toMatch(/A GET call sends no form/)
    expect(codes([client([form(fields(), {}, [on('submit', post({ form: false as never }))])])])).toEqual(['structure'])
  })

  it('callRoute sends an idempotency key only when it changes something, and repeats only a GET, while a condition holds', () => {
    const state = { ...STATE, wishlist: { type: 'answer', route: { plugin: 'wishlist', method: 'GET', route: '/items' }, initial: lit(null) } } satisfies Record<string, StateDeclaration>
    const call = (extra: Partial<Extract<Action, { action: 'callRoute' }>>): Action => ({ action: 'callRoute', plugin: 'wishlist', route: '/items', method: 'GET', ...extra })
    const loading = (action: Action) => [client([button(on('load', action))], state)]
    expect(codes(loading(call({ result: 'wishlist', repeat: { every: 3, while: ex('(state.wishlist.count ?? 0) < 5') } })))).toEqual([])
    expect(codes([client([button(on('click', call({ method: 'POST', idempotent: true })))], state)])).toEqual([])
    expect(codes([client([button(on('click', call({ idempotent: true })))], state)])).toEqual(['action'])
    expect(codes([client([button(on('click', call({ method: 'POST', repeat: { every: 3, while: ex('true') } })))], state)])).toEqual(['action'])
    expect(codes(loading(call({ repeat: { every: 3, while: ex('state.count') } })))).toEqual(['expression'])
    for (const every of [1, 61, 2.5]) expect(codes(loading(call({ repeat: { every, while: ex('true') } }))), String(every)).toEqual(['structure'])
    expect(codes(loading(call({ repeat: { every: 3, while: ex('true'), live: true } as never })))).toEqual(['structure'])
  })

  it('an answer state names a visitor route that says what it answers, and starts as nothing', () => {
    const answer = (route: string, method: 'GET' | 'POST' = 'GET', initial: unknown = null): Record<string, StateDeclaration> => ({ kept: { type: 'answer', route: { plugin: 'wishlist', method, route }, initial: lit(initial as null) } })
    expect(codes([client([], answer('/items'))])).toEqual([])
    expect(codes([client([], answer('/other'))])).toEqual(['state'])
    // The POST route declares no answer: nothing can be typed, so nothing keeps it.
    expect(issues([client([], answer('/items', 'POST'))])[0]?.message).toMatch(/doesn't say what it answers/)
    expect(codes([client([], answer('/items', 'GET', 'x'))])).toEqual(['state'])
    expect(codes([client([], answer('/items'))], { visitorRoutes: undefined })).toEqual(['state'])
    expect(codes([client([], { odd: { type: 'answer', initial: lit(null) } as StateDeclaration })])).toEqual(['structure'])
    expect(codes([client([], { odd: { type: 'text', route: { plugin: 'wishlist', method: 'GET', route: '/items' }, initial: lit('') } })])).toEqual(['structure'])
  })

  it('keeps only text, numbers and on/off in the browser', () => {
    expect(codes([client([], { cart: { type: 'text', kept: true, initial: lit('') } })])).toEqual([])
    expect(codes([client([], { open: { type: 'boolean', kept: true, initial: lit(false) } })])).toEqual([])
    expect(codes([client([], { tags: { type: 'list', items: 'text', kept: true, initial: lit([]) } })])).toEqual(['structure'])
    expect(codes([client([], { cart: { type: 'text', kept: false, initial: lit('') } as unknown as StateDeclaration })])).toEqual(['structure'])
  })

  it('playInteraction names an interaction the page has', () => {
    expect(codes([client([button(on('click', { action: 'playInteraction', interaction: 'reveal' }))])])).toEqual([])
    expect(codes([client([button(on('click', { action: 'playInteraction', interaction: 'missing' }))])])).toEqual(['action'])
    expect(codes([client([button(on('click', { action: 'playInteraction', interaction: 'reveal' }))])], { interactions: undefined })).toEqual(['action'])
    expect(codes([client([button(on('click', { action: 'playInteraction', interaction: '__proto__' }))])])).toEqual(['structure'])
  })

  it('keeps what load plays to five seconds in all (WCAG 2.2.2): a chain of interactions adds up', () => {
    const play = (interaction: string): Action => ({ action: 'playInteraction', interaction })
    const timed: ValidateTreeOptions = { interactions: id => id === 'reveal' ? { duration: 3000 } : id === 'pop' ? { duration: 2000 } : id === 'long' ? { duration: MAX_LOAD_INTERACTION_MS } : false }
    expect(codes([client([button(on('load', play('reveal'), play('pop')))])], timed)).toEqual([])
    expect(codes([client([button(on('load', play('reveal'), play('reveal')))])], timed)).toEqual(['action'])
    // Sixteen plays of five seconds each, one after the other: eighty seconds no visitor started.
    expect(codes([client([button(on('load', ...Array.from({ length: MAX_ACTIONS }, () => play('long'))))])], timed)).toEqual(['action'])
    expect(codes([client([button(on('load', play('long')))])], timed)).toEqual([])
    // A visitor's click starts what it plays.
    expect(codes([client([button(on('click', play('reveal'), play('reveal')))])], timed)).toEqual([])
    // When how long they run isn't known, load plays one interaction at most.
    expect(codes([client([button(on('load', play('reveal')))])])).toEqual([])
    expect(codes([client([button(on('load', play('reveal'), play('reveal')))])])).toEqual(['action'])
    expect(codes([client([button(on('load', play('reveal'), { action: 'toggleState', state: 'open' }))])])).toEqual([])
    // A time that isn't a time counts as too long.
    expect(codes([client([button(on('load', play('reveal')))])], { interactions: () => ({ duration: Number.NaN }) })).toEqual(['action'])
  })

  it('refuses an action that is not one of the eight, or an expression in it that is not an expression', () => {
    expect(codes([client([button(on('click', { action: 'runScript', code: 'alert(1)' } as unknown as Action))])])).toEqual(['structure'])
    expect(codes([client([button(on('click', { action: 'setState', state: 'count', value: { expr: 'state.count + 1' } } as unknown as Action))])])).toEqual(['structure'])
    expect(codes([client([button(on('click', { action: 'toggleState', state: 'open', extra: true } as unknown as Action))])])).toEqual(['structure'])
  })
})

describe('sockets (decision 0011 point 21.6)', () => {
  const sockets: ValidateTreeOptions = { visitorSockets: (plugin, path) => plugin === 'chat' && path === '/rooms/:room' ? { messages: ['say'] } : undefined }
  const state = { ...STATE, live: { type: 'socket', initial: lit(null) } } as Record<string, StateDeclaration>
  const listen: Action = { action: 'listenSocket', plugin: 'chat', path: '/rooms/:room', socket: 'live', params: { room: ex('"lobby"') } }
  const send = (type: string): Action => ({ action: 'sendSocket', socket: 'live', type })

  it('listens on load into a socket state, sends on a click, and refuses what the plugin does not give', () => {
    expect(codes([client([button(on('load', listen), on('click', send('say')))], state)], sockets)).toEqual([])
    expect(codes([client([button(on('click', send('shout'))), button(on('load', listen))], state)], sockets)).toEqual(['action'])
    expect(codes([client([button(on('load', { ...listen, plugin: 'other' }))], state)], sockets)).toEqual(['action'])
    // Not checkable without the plugins' sockets: deny by default.
    expect(codes([client([button(on('load', listen))], state)])).toEqual(['action'])
  })

  it('needs the parameters of the path, a socket state, and something listening before it sends', () => {
    expect(codes([client([button(on('load', { ...listen, params: {} }))], state)], sockets)).toEqual(['action'])
    expect(codes([client([button(on('load', { ...listen, socket: 'query' }))], state)], sockets)).toEqual(['action'])
    expect(codes([client([button(on('click', send('say')))], state)], sockets)).toEqual(['action'])
    expect(codes([client([button(on('click', { action: 'setState', state: 'live', value: ex('1') }))], state)], sockets)).toEqual(['action'])
  })

  it('runs what comes after a message as on load: it reads and changes the island, never leaves it or opens a socket', () => {
    const then = (...actions: Action[]): Action => ({ ...listen, then: actions })
    expect(codes([client([button(on('load', then({ action: 'setState', state: 'count', value: ex('state.count + 1') })))], state)], sockets)).toEqual([])
    expect(codes([client([button(on('load', then({ action: 'navigate', to: { kind: 'literal', value: '/a' } })))], state)], sockets)).toEqual(['action'])
    expect(codes([client([button(on('load', then(listen)))], state)], sockets)).toEqual(['action'])
  })

  it('does not listen on a click only: starts as nothing and cannot be listened without a state', () => {
    expect(codes([client([], { live: { type: 'socket', initial: lit({ status: 'open' }) } })], sockets)).toEqual(['state'])
  })
})

describe('island state', () => {
  it('types a list\'s items, and checks the first value against them', () => {
    expect(codes([client([], { tags: { type: 'list', items: 'number', initial: lit([1, 2]) } })])).toEqual([])
    expect(codes([client([], { tags: { type: 'list', items: 'number', initial: lit(['a']) } })])).toEqual(['state'])
    expect(codes([client([], { tags: { type: 'list', initial: lit([1]) } })])).toEqual(['state'])
    expect(codes([client([], { open: { type: 'boolean', items: 'text', initial: lit(false) } })])).toEqual(['structure'])
  })

  it('starts a list of search results empty: searchSite fills it', () => {
    expect(codes([client([], { found: { type: 'list', items: 'searchResult', initial: lit([]) } })])).toEqual([])
    expect(codes([client([], { found: { type: 'list', items: 'searchResult', initial: lit([{ title: 'a', url: '/a', excerpt: '' }]) } })])).toEqual(['state'])
    expect(codes([client([], { found: { type: 'list', items: 'searchResult', initial: lit(['a']) } })])).toEqual(['state'])
  })
})

describe('events in reviews and locks', () => {
  it('are compared as a field of the element, and can be locked', () => {
    const same = (...events: EventHandler[]): ElementNode => ({ ...el('button', { type: 'button' }, [text('Go', 'go')], 'b'), events })
    const before = tree(client([same(on('click', { action: 'toggleState', state: 'open' }))]))
    const after = tree(client([same(on('click', { action: 'setState', state: 'open', value: ex('true') }))]))
    expect(diffTrees(before, after)).toMatchObject([{ kind: 'changed', fields: ['events'] }])
    const locked: ElementNode = { ...button(on('click', { action: 'toggleState', state: 'open' })), locks: { properties: ['events'] } }
    expect(codes([client([locked])])).toEqual([])
  })
})
