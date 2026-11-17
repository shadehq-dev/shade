import { createRuntime, ExpressionError, LINK_SCHEMES, type PlainValue, type Runtime } from '@shadestack/expressions/evaluation'
import type { AccountStep, CallRouteStatus, EventName, RouteMethod, SendFormStatus } from '@shadestack/tree'
import type { AccountAnswer } from './account.ts'
import type { Listening, SocketEvents, SocketLink } from './socket.ts'
import { addressOf } from './attributes.ts'
import { RENDER_LIMITS, RenderLimitError, type RenderBudget } from './limits.ts'
import { HANDLER_ATTRIBUTE, type ClientIslandData, type ResolvedNode, type StateType, type TemplateAction, type TemplateEvent, type TemplateValue } from './resolved.ts'
import { evaluateLive, evaluateTemplate, type Handler, type LiveScope, type TemplateIssue } from './template.ts'

/*
 * The client islands' runtime (decision 0017), shared by the four renderers: an island's state, what it shows for that
 * state (`view`), and its events' actions (decision 0014). The frameworks hold the state their own way (React's
 * `useSyncExternalStore`, Vue's refs, Svelte's runes; Astro patches the DOM itself) and render the view's nodes with
 * their own components; events are caught once on the island's wrapper (`listenIsland`) and run here, so every
 * framework runs exactly the same actions:
 * - `setState` and `toggleState` change the island's own declared state, with values of exactly its type;
 * - `navigate` goes only to a URL that passes the links' scheme allow-list, checked here before going;
 * - `submitForm` submits a form of the island, by its id;
 * - `sendForm` sends a form to SHADE's form builder (`sendForm`, by default `sendToShade`), its outcome in state;
 * - `searchSite` searches the site's index (`search`, by default `searchPagefind`), its results in state;
 * - `callRoute` calls a plugin's public or user route through the caller's `callRoute` (`callUserRoute`, decision 0011),
 *   keeps its answer in an answer state and says how it went in a text state; a repeating one with `realtime` also listens
 *   to the route's realtime updates (`listen`) and calls again as soon as one comes;
 * - `playInteraction` asks the interactions' runtime (B5) to play one, with an event on the island;
 * - `copyText` copies a text (`copy`), `copied` or `failed` in a text state;
 * - `account` runs a step of SHADE's own account routes (`account`, by default `accountStep`): how it went in a text
 *   state, who is signed in in an account state; a step with a form sends only its own fields. Its code is a chunk of
 *   its own (`loadAccount`), loaded only on a page whose islands have an account part.

 * - `listenSocket` and `sendSocket` listen to and send on a plugin's socket (decision 0011 point 21.6; `./socket`);
 *
 * An action that fails stops the ones after it and is reported with its code, never the values (decision 0019).
 *
 * A state marked `kept` starts, once the island is in the page, from what the visitor's browser kept under its name
 * (`shade.kept.<name>` in local storage), and every change is kept there and told to the page's other islands with a
 * kept state of that name and type, so an island on one page and one on the next share it (a cart's id). Where the
 * browser keeps nothing (a private window, storage turned off) it lives as long as the page.
 */

export interface IslandOptions {
  /**
   * Calls a plugin's public or user route and gives its JSON answer: `callUserRoute(plugin, route, { method, query,
   * body, baseUrl })` of `@shadestack/client`, `baseUrl` being where SHADE's user API is (`userApiBase`). An answer
   * that is not 2xx throws an error with its HTTP `status`.
   */
  callRoute?: (plugin: string, route: string, options: { method: RouteMethod, query?: Record<string, string | number | boolean>, body?: Record<string, PlainValue>, baseUrl: string, idempotencyKey?: string }) => Promise<unknown>
  /** Waits before a repeating route call (`repeat`). Default: `setTimeout`. */
  schedule?: (run: () => void, ms: number) => void
  /**
   * Listens to a realtime route's updates at its address (`repeat.realtime`, decision 0010 point 24) and calls `changed` for
   * each, and when the connection comes back after it dropped; gives what stops listening. Default:
   * `listenForChanges`, the browser's `EventSource`.
   */
  listen?: (address: string, changed: () => void) => () => void
  /** Opens a socket at a `ws://` address. Default: the browser's WebSocket. */
  socket?: (address: string, events: SocketEvents) => SocketLink
  /** Where kept state is kept. Default: the browser's local storage, when it has one. */
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null
  /** Sends a form to a form of the form builder, and says how it went. Default: `sendToShade`. */
  sendForm?: (form: string, body: FormSubmission) => Promise<Exclude<SendFormStatus, 'sending'>>
  /** Searches the site's index. Default: `searchPagefind`. */
  search?: (query: string) => Promise<SearchResult[]>
  /** Goes to a checked URL. Default: `location.assign`. */
  navigate?: (url: string) => void
  /** Copies a text. Default: the clipboard's. */
  copy?: (text: string) => Promise<void>
  /** Runs a step of SHADE's own account routes with its form's fields. Default: `accountStep` at `userApiBase()`. */
  account?: (step: AccountStep, fields: Readonly<Record<string, string>>) => Promise<AccountAnswer>
  /** A failed action or expression. Default: `reportIslandError`. */
  onError?: (error: IslandError) => void
  /**
   * A budget the view shares with others, spent in place (`resolvePage` gives its islands' first views what the page
   * left). Past it, `view` throws the `RenderLimitError` instead of showing nothing. Default: a full render's per view.
   */
  budget?: RenderBudget
}

/** What failed in an island, without the data's values. */
export interface IslandError {
  island: string
  /** `text`, `attributes.href`, `if`, `each`, or an action (`navigate`, `callRoute`). */
  place: string
  code: string
  path?: string
}

/**
 * The default for `onError`: in the browser, an error with the island's key and what failed (never the values),
 * thrown outside the island so the page goes on, and so `reportErrors` (`@shadestack/client`, decision 0019) sends it
 * to the error log when the site has turned that on. On a server (no `window`: a framework rendering the island's
 * first view) nothing is thrown: an error thrown there would be an uncaught exception that stops the server. The
 * server's first view is reported by `resolvePage` instead, as issues of the island.
 */
export function reportIslandError(error: IslandError): void {
  if (typeof window === 'undefined') return
  const failure = new Error(`SHADE island ${error.island}: ${error.place} failed (${error.code}${error.path ? ` at ${error.path}` : ''})`)
  failure.name = 'ShadeIslandError'
  queueMicrotask(() => {
    throw failure
  })
}

/**
 * Where SHADE's user API is: the address the page names in its `shade-user-api` meta tag, without a trailing slash,
 * else the frontend's own origin (`''`, a proxy sending `/api/v1/user/*` to SHADE). Forms and route calls go there.
 */
export function userApiBase(): string {
  return (globalThis.document?.querySelector<HTMLMetaElement>('meta[name="shade-user-api"]')?.content ?? '').replace(/\/+$/, '')
}

/** What `sendForm` sends: what core's `/api/v1/user/forms/:id/submit` takes (`FormSubmitInput`). */
export interface FormSubmission {
  values: Record<string, string | boolean>
  website: string
  elapsedMs: number
  consent?: string
  pageId?: string
}

/** The form an action sends: the one its element stands on or in, or the island's form with the id `id`. */
function formOf(element: Element | undefined, id: string | undefined): HTMLFormElement {
  const form = id === undefined ? element?.closest('form') : element?.closest('shade-island')?.querySelector(`form[id="${CSS.escape(id)}"]`)
  if (!(form instanceof HTMLFormElement)) throw new ExpressionError('structure', 'The island has no such form')
  return form
}

/**
 * What a form sends: its named controls' values by name (a checkbox on or off, the chosen radio), the hidden `website`
 * field bots fill in, and the label of a ticked `consent` box, the text the visitor agreed to.
 */
function readForm(form: HTMLFormElement): { values: Record<string, string | boolean>, website: string, consent: string } {
  const values: Record<string, string | boolean> = {}
  let consent = ''
  for (const control of form.elements) {
    if (!(control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement) || !control.name || control.disabled) continue
    if (control instanceof HTMLInputElement && ['submit', 'button', 'reset', 'image'].includes(control.type)) continue
    if (control.name === 'website') continue
    if (control.name === 'consent') {
      if (control instanceof HTMLInputElement && control.checked) consent = control.labels?.[0]?.textContent?.trim() ?? ''
      continue
    }
    if (control instanceof HTMLInputElement && control.type === 'checkbox') values[control.name] = control.checked
    else if (control instanceof HTMLInputElement && control.type === 'radio') {
      if (control.checked) values[control.name] = control.value
    } else values[control.name] = control.value
  }
  const website = form.elements.namedItem('website')
  return { values, website: website instanceof HTMLInputElement ? website.value : '', consent }
}

/** An account step that went as asked: the actions after it run. */
const ACCOUNT_DONE: ReadonlySet<string> = new Set(['signedIn', 'signedOut', 'confirmLink', 'resetLink', 'checkEmail', 'linkSent', 'confirmed', 'passwordChanged', 'deleted', 'downloaded'])

/**
 * The account action's code (`./account`), loaded once, the first time an island shows an account step (`start`) or
 * runs one: a page without account parts never fetches it. A chunk that doesn't load fails the action like any other
 * error, and is asked for again the next time.
 */
let accountCode: Promise<typeof import('./account.ts')> | null = null
const loadAccount = (): Promise<typeof import('./account.ts')> =>
  accountCode ??= import('./account.ts').catch((error: unknown) => {
    accountCode = null
    throw error
  })

const loadSocket = () => import('./socket.ts')

/** How long a repeating route call repeats: `@shadestack/tree`'s `MAX_REPEAT_MS` (its schemas stay out of the browser). */
const MAX_REPEAT_MS = 120_000

/**
 * The default for `listen`: the route's realtime updates as server-sent events (decision 0010 point 24), with the
 * visitor's cookies. Each `changed` event only says "ask again", never what changed: the route's own check decides
 * what the page sees. The browser reconnects by itself; once it is back, something may have changed meanwhile.
 * Without `EventSource` (a server, an old browser) it listens to nothing: the repeat's `every` still asks.
 */
export function listenForChanges(address: string, changed: () => void): () => void {
  const Source = globalThis.EventSource as typeof EventSource | undefined
  if (!Source) return () => {}
  const source = new Source(address, { withCredentials: true })
  let opened = false
  source.addEventListener('changed', () => changed())
  source.addEventListener('open', () => {
    if (opened) changed()
    opened = true
  })
  return () => source.close()
}

/** A visitor route's address, as `callUserRoute` makes it. */
function routeAddress(plugin: string, route: string, query: Readonly<Record<string, string | number | boolean>>): string {
  const search = new URLSearchParams(Object.entries(query).map(([key, given]) => [key, String(given)]))
  return `${userApiBase()}/api/v1/user/${plugin}${route}${search.size ? `?${search}` : ''}`
}

/** The event a kept state's change is told to the page's other islands with. */
const KEPT_EVENT = 'shade:kept'

/** The maintenance refusal (decision 0002 point 16): 503 with the key `api.errors.maintenance`. */
const MAINTENANCE_KEY = 'api.errors.maintenance'

/**
 * How a route call that didn't go well went: called too often, refused (a value, a sign-in, a role), closed for
 * maintenance, or failed.
 */
function callStatus(error: unknown): Exclude<CallRouteStatus, 'sending' | 'done'> {
  const status = error && typeof error === 'object' && 'status' in error ? (error as { status: unknown }).status : undefined
  if (status === 429) return 'busy'
  if (status === 503 && (error as { key?: unknown }).key === MAINTENANCE_KEY) return 'closed'
  return typeof status === 'number' && status >= 400 && status < 500 ? 'refused' : 'failed'
}

/** A search result's fields: `@shadestack/tree`'s `SEARCH_RESULT_FIELDS` (its schemas stay out of the browser). */
const SEARCH_RESULT_FIELDS = ['title', 'url', 'excerpt'] as const

/** One of `searchSite`'s results. */
export type SearchResult = Record<typeof SEARCH_RESULT_FIELDS[number], string>

/** The most results `searchSite` keeps. */
export const SEARCH_RESULTS = 20

/**
 * The default `sendForm`: posts to SHADE's user API, at the address the page names in its `shade-user-api` meta tag
 * (as forms do), else on the frontend's own origin (a proxy sending `/api/v1/user/*` to SHADE). Without
 * the visitor's cookies: sending a form is public. A refused value is `invalid`, too many sends `busy`, SHADE in
 * maintenance mode `closed` (decision 0002 point 16), anything else `failed`.
 */
export async function sendToShade(form: string, body: FormSubmission): Promise<Exclude<SendFormStatus, 'sending'>> {
  const base = userApiBase()
  try {
    const response = await fetch(`${base}/api/v1/user/forms/${encodeURIComponent(form)}/submit`, {
      method: 'POST',
      headers: { 'accept': 'application/json', 'content-type': 'application/json' },
      credentials: 'omit',
      body: JSON.stringify(body)
    })
    if (response.ok) return 'sent'
    if (response.status === 503) {
      const answer = await response.json().catch(() => null) as { error?: { key?: unknown } } | null
      if (answer?.error?.key === MAINTENANCE_KEY) return 'closed'
    }
    return response.status === 429 ? 'busy' : response.status === 400 || response.status === 422 ? 'invalid' : 'failed'
  } catch {
    return 'failed'
  }
}

/** Text without markup: an excerpt's `<mark>`s and entities, read by the browser's parser (which runs nothing). */
const plainText = (html: string): string =>
  typeof DOMParser === 'undefined' ? html.replace(/<[^>]*>/g, '') : new DOMParser().parseFromString(html, 'text/html').body.textContent ?? ''

interface Pagefind {
  search: (query: string) => Promise<{ results: { data: () => Promise<{ url: string, excerpt: string, meta?: { title?: string } }> }[] } | null>
}

let pagefind: Promise<Pagefind> | null = null

/**
 * The default `search`: Pagefind's index, which the site's build writes to `/pagefind` (`@shadestack/astro`), loaded
 * once. Pagefind follows the page's `<html lang>`. Its first `SEARCH_RESULTS` results, as plain text.
 */
export async function searchPagefind(query: string): Promise<SearchResult[]> {
  const address = '/pagefind/pagefind.js'
  // The site's own file, loaded by the browser: no bundler may resolve it (Vite's comment, and webpack's, which
  // Turbopack reads too: a Next.js build otherwise stops on a module it can't find).
  pagefind ??= import(/* @vite-ignore */ /* webpackIgnore: true */ address) as Promise<Pagefind>
  const found = await (await pagefind).search(query)
  const results = await Promise.all((found?.results ?? []).slice(0, SEARCH_RESULTS).map(result => result.data()))
  return results.map(result => ({ title: plainText(result.meta?.title ?? ''), url: result.url, excerpt: plainText(result.excerpt) }))
}

/** What an event the island answers carries from its element. */
export interface EventDetails {
  value: string
  checked: boolean
  key?: string
}

export interface Island {
  readonly key: string
  /** The current state. A new object after every change. */
  state: () => Readonly<Record<string, PlainValue>>
  /** A number that changes with the state (for `useSyncExternalStore` and the like). */
  version: () => number
  subscribe: (listener: () => void) => () => void
  /** What the island shows now: its nodes, with `data-shade-on` on the elements that answer events. */
  view: () => readonly ResolvedNode[]
  /** Whether the element with this handler answers `on` (and that key), and whether its default must not happen. */
  answers: (handler: number, on: EventName, key?: string) => { prevent: boolean } | null
  /** Runs the actions the element with this handler has for `on`. Resolves when they are done or one failed. */
  dispatch: (handler: number, on: EventName, details: EventDetails, element?: Element) => Promise<void>
  /** Runs the `load` events, once, after the island is in the page. Calling it after `stop` runs the island again. */
  start: (root?: Element) => Promise<void>
  /**
   * Ends the island's work: clears its waiting route calls, stops listening to realtime updates and to the page's other
   * islands' kept state, and makes what is still running (a route call or a form on its way) and later state changes
   * do nothing. For the framework to call when the island leaves the page (`connectIsland`'s function does).
   */
  stop: () => void
}

const scalar = (kind: 'text' | 'number' | 'boolean', value: unknown) =>
  kind === 'text' ? typeof value === 'string' : kind === 'number' ? typeof value === 'number' && Number.isFinite(value) : typeof value === 'boolean'

/** Whether `value` is one search result: exactly its fields, each text. */
const isSearchResult = (value: unknown): boolean =>
  !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === SEARCH_RESULT_FIELDS.length
  && SEARCH_RESULT_FIELDS.every(field => typeof (value as Record<string, unknown>)[field] === 'string')

/** Whether `value` is plain JSON: what a route's answer may be. */
const isJson = (value: unknown, depth = 0): boolean => {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (depth > 32 || typeof value !== 'object') return false
  return Array.isArray(value)
    ? value.every(item => isJson(item, depth + 1))
    : Object.getPrototypeOf(value) === Object.prototype && Object.values(value).every(item => isJson(item, depth + 1))
}

/** Whether `value` is exactly of the state's type (never nothing, except a route's answer before it has answered). */
export function fitsStateType(type: StateType, value: unknown): boolean {
  if (type.type === 'answer' || type.type === 'socket') return isJson(value)
  if (type.type === 'account') {
    if (value === null) return true
    if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return false
    const { name, email, ...rest } = value as Record<string, unknown>
    return typeof name === 'string' && typeof email === 'string' && !Object.keys(rest).length
  }
  if (type.type === 'list') {
    const items = type.items
    return Array.isArray(value) && value.length <= RENDER_LIMITS.items && value.every(item => items === 'searchResult' ? isSearchResult(item) : scalar(items, item))
  }
  return scalar(type.type, value)
}

/** An island from its data (`ClientIslandData`), in the browser or on the server (its first view). */
export function createIsland(data: ClientIslandData, options: IslandOptions = {}): Island {
  let runtime: Runtime
  try {
    runtime = createRuntime({ locale: data.locale, ...(data.timeZone ? { timeZone: data.timeZone } : {}), ...(data.translations ? { translations: data.translations } : {}) })
  } catch {
    runtime = createRuntime({ locale: 'en' })
  }
  const onError = options.onError ?? reportIslandError
  const report = (issue: TemplateIssue | IslandError) => onError({ island: data.key, place: issue.place, code: issue.code, ...(issue.path ? { path: issue.path } : {}) })
  let state: Readonly<Record<string, PlainValue>> = Object.freeze({ ...data.state })
  let version = 0
  const listeners = new Set<() => void>()
  let cached: { version: number, nodes: readonly ResolvedNode[], handlers: Handler[] } | null = null
  let started = false
  // An idempotent call's key, kept per action until a call of it is done; a repeating call's first time.
  const idempotencyKeys = new WeakMap<TemplateAction, string>()
  const repeating = new WeakMap<TemplateAction, number>()
  // A repeating call's turn: a scheduled call runs only if no realtime update called it meanwhile.
  const turns = new WeakMap<TemplateAction, number>()
  // A realtime repeating call's listener, at the address it listens to.
  const listening = new Map<TemplateAction, { address: string, stop: () => void }>()
  const stopListening = (action: TemplateAction) => {
    listening.get(action)?.stop()
    listening.delete(action)
  }
  const sockets = new Map<string, Listening>()
  // When the island came into the page: a form sent much sooner is a bot's (core's `submitForm`).
  const openedAt = Date.now()
  // `stop` ends the island's work: `epoch` tells what began before it, `stopped` blocks state changes after it.
  let stopped = false
  let epoch = 0
  const timers = new Set<ReturnType<typeof setTimeout>>()
  let unlistenKept: (() => void) | null = null
  // The forms being sent: a second send of one waits for the first to end.
  const sending = new WeakSet<HTMLFormElement>()

  const render = () => {
    if (cached?.version === version) return cached
    const handlers: Handler[] = []
    let nodes: readonly ResolvedNode[]
    try {
      nodes = evaluateTemplate(data.template, { state }, { runtime, locale: data.locale, handlers, onIssue: report, ...(options.budget ? { budget: options.budget } : {}) })
    } catch (error) {
      if (options.budget && error instanceof RenderLimitError) throw error
      report({ island: data.key, place: 'view', code: error instanceof Error ? error.name : 'error' })
      nodes = []
    }
    cached = { version, nodes, handlers }
    return cached
  }

  const storage = (): Pick<Storage, 'getItem' | 'setItem'> | null => {
    if (options.storage !== undefined) return options.storage
    try {
      return globalThis.localStorage ?? null
    } catch {
      return null
    }
  }
  const keptName = (name: string) => `shade.kept.${name}`
  const typeOf = (name: string) => Object.hasOwn(data.types, name) ? data.types[name] : undefined
  const isKept = (name: string) => {
    const type = typeOf(name)
    return !!type && (type.type === 'text' || type.type === 'number' || type.type === 'boolean') && type.kept === true
  }

  const change = (name: string, value: unknown) => {
    if (stopped) return
    state = Object.freeze({ ...state, [name]: value as PlainValue })
    version++
    for (const listener of [...listeners]) listener()
  }

  const setState = (name: string, value: unknown) => {
    const type = typeOf(name)
    if (!type) throw new ExpressionError('structure', 'The island has no such state')
    if (!fitsStateType(type, value)) throw new ExpressionError(value === null || value === undefined ? 'empty' : 'type', 'The value does not fit the state')
    change(name, value)
    if (!isKept(name)) return
    try {
      storage()?.setItem(keptName(name), JSON.stringify(value))
    } catch {
      // Full or turned off: it lives as long as the page.
    }
    globalThis.dispatchEvent?.(new CustomEvent(KEPT_EVENT, { detail: { name, type: type.type, value, from: data.key } }))
  }

  /** What the browser kept for this state, when it is of the state's type. */
  const keptValue = (name: string): { value: unknown } | null => {
    try {
      const raw = storage()?.getItem(keptName(name))
      if (raw === null || raw === undefined) return null
      const value: unknown = JSON.parse(raw)
      return fitsStateType(typeOf(name)!, value) ? { value } : null
    } catch {
      return null
    }
  }

  const value = (template: TemplateValue, scope: LiveScope): unknown => 'live' in template ? evaluateLive(template, scope, runtime) : template.value

  const find = (handler: number, on: EventName, key?: string): { events: TemplateEvent[], scope: LiveScope } | null => {
    const entry = render().handlers[handler]
    if (!entry) return null
    const events = entry.events.filter(event => event.on === on && (event.key === undefined || event.key === key))
    return events.length ? { events, scope: entry.scope } : null
  }

  const run = async (actions: readonly TemplateAction[], scope: LiveScope, element: Element | undefined): Promise<void> => {
    const began = epoch
    const gone = () => stopped || epoch !== began
    const fields = (templates: Record<string, TemplateValue>) => Object.fromEntries(Object.entries(templates).map(([name, template]) => [name, value(template, { ...scope, state })]))
    for (const action of actions) {
      if (gone()) return
      try {
        switch (action.action) {
          case 'setState':
            setState(action.state, value(action.value, { ...scope, state }))
            break
          case 'toggleState': {
            const current = state[action.state]
            if (typeof current !== 'boolean') throw new ExpressionError('type', 'Only on/off state is toggled')
            setState(action.state, !current)
            break
          }
          case 'navigate': {
            // A link field's value goes to its address (an entry's is resolved on the server: none here).
            const url = runtime.url(addressOf(value(action.to, { ...scope, state }), { runtime, locale: data.locale }), LINK_SCHEMES)
            if (!url) throw new ExpressionError('empty', 'There is no address to go to')
            ;(options.navigate ?? ((target: string) => globalThis.location.assign(target)))(url)
            break
          }
          case 'submitForm': {
            const root = element?.closest('shade-island')
            const form = root?.querySelector(`form[id="${CSS.escape(action.form)}"]`)
            if (!(form instanceof HTMLFormElement)) throw new ExpressionError('structure', 'The island has no such form')
            form.requestSubmit()
            break
          }
          case 'sendForm': {
            const form = formOf(element, action.form)
            // Sent once at a time: a second send while the first is on its way does nothing.
            if (sending.has(form)) return
            if (!form.reportValidity()) {
              setState(action.status, 'invalid')
              return
            }
            const { values, website, consent } = readForm(form)
            setState(action.status, 'sending')
            sending.add(form)
            let outcome: Exclude<SendFormStatus, 'sending'>
            try {
              outcome = await (options.sendForm ?? sendToShade)(action.to, {
                values,
                website,
                elapsedMs: Date.now() - openedAt,
                ...(consent ? { consent } : {}),
                ...(action.page ? { pageId: action.page } : {})
              })
            } finally {
              sending.delete(form)
            }
            if (gone()) return
            setState(action.status, outcome)
            // A form not sent stops the actions after it; its status says why.
            if (outcome !== 'sent') return
            form.reset()
            break
          }
          case 'searchSite': {
            const query = value(action.query, { ...scope, state })
            const text = typeof query === 'string' ? query.trim() : ''
            const results = text ? await (options.search ?? searchPagefind)(text) : []
            if (gone()) return
            setState(action.results, results.slice(0, SEARCH_RESULTS))
            break
          }
          case 'callRoute': {
            if (!options.callRoute) throw new ExpressionError('context', 'This page can\'t call routes')
            const query: Record<string, string | number | boolean> = {}
            for (const [field, template] of Object.entries(action.query)) {
              const given = value(template, { ...scope, state })
              // Nothing is left out of the address; a list isn't sent there.
              if (typeof given === 'string' || typeof given === 'number' || typeof given === 'boolean') query[field] = given
            }
            const body: Record<string, PlainValue> = {}
            let sentForm: HTMLFormElement | undefined
            if (action.form !== undefined) {
              // A form goes as `sendForm` sends one: its controls, the honeypot, how long it was open, the consent text.
              const form = formOf(element, action.form === true ? undefined : action.form)
              // Sent once at a time, as `sendForm`.
              if (sending.has(form)) return
              if (!form.reportValidity()) {
                if (action.status === undefined) throw new ExpressionError('empty', 'The form is not filled in')
                setState(action.status, 'refused')
                return
              }
              const { values, website, consent } = readForm(form)
              Object.assign(body, values, { website, elapsedMs: Date.now() - openedAt }, consent ? { consent } : {})
              sentForm = form
            }
            for (const [field, template] of Object.entries(action.body)) body[field] = value(template, { ...scope, state }) as PlainValue
            if (action.status !== undefined) setState(action.status, 'sending')
            let answer: unknown
            if (sentForm) sending.add(sentForm)
            try {
              if (action.idempotent && !idempotencyKeys.has(action)) idempotencyKeys.set(action, globalThis.crypto.randomUUID())
              answer = await options.callRoute(action.plugin, action.route, {
                method: action.method,
                baseUrl: userApiBase(),
                ...(action.idempotent ? { idempotencyKey: idempotencyKeys.get(action)! } : {}),
                ...(Object.keys(query).length ? { query } : {}),
                ...(Object.keys(body).length ? { body } : {})
              })
            } catch (error) {
              if (gone()) return
              // A call that didn't go well ends its repeat, live or not.
              stopListening(action)
              // With a status, the island shows how it went and the actions after it don't run; without, it is reported.
              if (action.status === undefined) throw error
              setState(action.status, callStatus(error))
              return
            } finally {
              if (sentForm) sending.delete(sentForm)
            }
            if (gone()) return
            idempotencyKeys.delete(action)
            if (action.result !== undefined) setState(action.result, answer ?? null)
            if (action.status !== undefined) setState(action.status, 'done')
            if (action.repeat) {
              // Again in a while, as long as its condition holds and two minutes haven't passed since the first.
              const first = repeating.get(action) ?? Date.now()
              repeating.set(action, first)
              const turn = (turns.get(action) ?? 0) + 1
              turns.set(action, turn)
              if (value(action.repeat.while, { ...scope, state }) === true && Date.now() - first + action.repeat.every * 1000 <= MAX_REPEAT_MS) {
                ;(options.schedule ?? ((later: () => void, ms: number) => {
                  const timer = setTimeout(() => {
                    timers.delete(timer)
                    later()
                  }, ms)
                  timers.add(timer)
                }))(() => {
                  if (!gone() && turns.get(action) === turn) void run([action], scope, element)
                }, action.repeat.every * 1000)
                if (action.repeat.realtime) {
                  // And at once when SHADE says the answer changed; the scheduled call is then skipped.
                  const address = routeAddress(action.plugin, action.route, query)
                  if (listening.get(action)?.address !== address) {
                    stopListening(action)
                    const stop = (options.listen ?? listenForChanges)(address, () => {
                      if (gone()) return
                      turns.set(action, (turns.get(action) ?? 0) + 1)
                      void run([action], scope, element)
                    })
                    listening.set(action, { address, stop })
                  }
                }
              } else {
                repeating.delete(action)
                turns.delete(action)
                stopListening(action)
              }
            }
            break
          }
          case 'account': {
            // Only the step's own fields leave the form; a password is never in state or a binding.
            const { ACCOUNT_FORM_FIELDS, accountStep } = await loadAccount()
            if (gone()) return
            const fields: Record<string, string> = {}
            const names = ACCOUNT_FORM_FIELDS[action.step]
            let form: HTMLFormElement | null = null
            if (names) {
              form = formOf(element, action.form)
              // Sent once at a time, as `sendForm`.
              if (sending.has(form)) return
              if (!form.reportValidity()) return
              const { values } = readForm(form)
              for (const name of names) fields[name] = typeof values[name] === 'string' ? values[name] : ''
            }
            setState(action.status, 'sending')
            if (form) sending.add(form)
            let answer: AccountAnswer
            try {
              answer = await (options.account ?? ((step, given) => accountStep(userApiBase(), step, given)))(action.step, fields)
            } finally {
              if (form) sending.delete(form)
            }
            if (gone()) return
            for (const control of form?.querySelectorAll('input[type="password"]') ?? []) (control as HTMLInputElement).value = ''
            if (action.user !== undefined && answer.user !== undefined) setState(action.user, answer.user)
            setState(action.status, answer.status)
            // The actions after it run only when it went as asked; its status says why not.
            if (!ACCOUNT_DONE.has(answer.status)) return
            form?.reset()
            break
          }
          case 'copyText': {
            const given = value(action.text, { ...scope, state })
            const ok = await (options.copy ?? (text => navigator.clipboard.writeText(text)))(String(given ?? '')).then(() => true, (error: unknown) => {
              if (action.status === undefined) throw error
              return false
            })
            if (gone()) return
            if (action.status !== undefined) setState(action.status, ok ? 'copied' : 'failed')
            // Refused: the actions after it stop.
            if (!ok) return
            break
          }
          case 'listenSocket': {
            if (sockets.has(action.socket)) break
            const code = await loadSocket()
            if (gone() || sockets.has(action.socket)) return
            sockets.set(action.socket, code.listenSocket(code.socketAddress(userApiBase(), action.plugin, action.path, fields(action.params)), options.socket, {
              heard: heard => !gone() && setState(action.socket, heard),
              then: () => !gone() && void run(action.then, scope, element)
            }))
            break
          }
          case 'sendSocket': {
            if (!sockets.get(action.socket)?.send(action.type, fields(action.data))) throw new ExpressionError('structure', 'The socket is not open')
            break
          }
          case 'playInteraction':
            element?.closest('shade-island')?.dispatchEvent(new CustomEvent('shade:interaction', { bubbles: true, detail: { interaction: action.interaction, tree: action.tree, from: element } }))
            break
        }
      } catch (error) {
        if (gone()) return
        report({ island: data.key, place: action.action, code: error instanceof ExpressionError ? error.code : 'failed', ...(error instanceof ExpressionError && error.path ? { path: error.path } : {}) })
        return
      }
    }
  }

  return {
    key: data.key,
    state: () => state,
    version: () => version,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    view: () => render().nodes,
    answers: (handler, on, key) => {
      const found = find(handler, on, key)
      if (!found) return null
      return { prevent: on === 'submit' || found.events.some(event => event.actions.some(action => action.action === 'navigate')) }
    },
    dispatch: async (handler, on, details, element) => {
      const found = find(handler, on, details.key)
      if (!found) return
      for (const event of found.events) await run(event.actions, { ...found.scope, event: { value: details.value, checked: details.checked } }, element)
    },
    stop: () => {
      stopped = true
      epoch++
      started = false
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
      for (const action of [...listening.keys()]) stopListening(action)
      for (const link of sockets.values()) link.close()
      sockets.clear()
      unlistenKept?.()
      unlistenKept = null
    },
    start: async (root) => {
      if (started) return
      started = true
      stopped = false
      const began = epoch
      // Kept state: what the browser kept, then what the page's other islands keep from now on.
      const kept = Object.keys(data.types).filter(isKept)
      for (const name of kept) {
        const found = keptValue(name)
        if (found && found.value !== state[name]) change(name, found.value)
      }
      if (kept.length) {
        const onKept = (event: Event) => {
          const detail = (event as CustomEvent<{ name?: string, type?: string, value?: unknown, from?: string } | null>).detail
          if (!detail?.name || detail.from === data.key || !isKept(detail.name)) return
          const type = typeOf(detail.name)!
          if (type.type === detail.type && fitsStateType(type, detail.value) && detail.value !== state[detail.name]) change(detail.name, detail.value)
        }
        globalThis.addEventListener?.(KEPT_EVENT, onKept)
        unlistenKept = () => globalThis.removeEventListener?.(KEPT_EVENT, onKept)
      }
      const { handlers } = render()
      // An account step in view: its code starts loading now (a failure is reported when the step runs).
      if (handlers.some(handler => handler.events.some(event => event.actions.some(action => action.action === 'account')))) void loadAccount().catch(() => {})
      for (let index = 0; index < handlers.length; index++) {
        if (epoch !== began) return
        const loads = handlers[index]!.events.filter(event => event.on === 'load')
        const element = root?.querySelector(`[${HANDLER_ATTRIBUTE}="${index}"]`) ?? root
        for (const event of loads) await run(event.actions, handlers[index]!.scope, element ?? undefined)
      }
    }
  }
}

/** The DOM events islands listen for, and the island event each one is. `toggle` is a `details`' change. */
const DOM_EVENTS: readonly [string, EventName][] = [['click', 'click'], ['submit', 'submit'], ['change', 'change'], ['toggle', 'change'], ['input', 'input'], ['keydown', 'keydown']]

/** What an element gives an event's actions: its value (an input's text) and whether it is checked or open. */
function detailsOf(element: Element, event: Event): EventDetails {
  const target = element as Partial<HTMLInputElement & HTMLDetailsElement>
  return {
    value: typeof target.value === 'string' ? target.value : '',
    checked: target.checked === true || target.open === true,
    ...(event instanceof KeyboardEvent ? { key: event.key } : {})
  }
}

/**
 * Listens for the island's events on its wrapper (one listener per kind of event, for every element inside), and
 * runs the actions of the element that answers it. Returns a function that stops listening.
 */
export function listenIsland(root: Element, island: Island): () => void {
  const listeners = DOM_EVENTS.map(([type, on]) => {
    const listener = (event: Event) => {
      let element = event.target instanceof Element ? event.target.closest(`[${HANDLER_ATTRIBUTE}]`) : null
      while (element && root.contains(element)) {
        const handler = Number(element.getAttribute(HANDLER_ATTRIBUTE))
        const key = event instanceof KeyboardEvent ? event.key : undefined
        const answer = Number.isInteger(handler) ? island.answers(handler, on, key) : null
        if (answer) {
          if (answer.prevent) event.preventDefault()
          void island.dispatch(handler, on, detailsOf(element, event), element)
          return
        }
        element = element.parentElement?.closest(`[${HANDLER_ATTRIBUTE}]`) ?? null
      }
    }
    // `toggle` doesn't bubble: catch it on the way down.
    root.addEventListener(type, listener, type === 'toggle')
    return [type, listener] as const
  })
  return () => {
    for (const [type, listener] of listeners) root.removeEventListener(type, listener, type === 'toggle')
  }
}

/**
 * An island running on its wrapper element (review rendering 6): `onChange` after each change of its state (to show its
 * view again; leave it out where the framework subscribes itself, as React's `useSyncExternalStore` does), its events
 * caught on the wrapper (`listenIsland`) and its start actions run. Returns what stops it all, for the framework to call
 * when the element goes or the island is made again from new data. Every renderer runs its islands through it.
 */
export function connectIsland(island: Island, element: Element, onChange?: () => void): () => void {
  const unsubscribe = onChange ? island.subscribe(onChange) : () => {}
  const unlisten = listenIsland(element, island)
  void island.start(element)
  return () => {
    unsubscribe()
    unlisten()
    island.stop()
  }
}
