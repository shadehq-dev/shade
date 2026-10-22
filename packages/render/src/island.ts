import { createRuntime, ExpressionError, LINK_SCHEMES, type PlainValue, type Runtime } from '@shadestack/expressions/evaluation'
import type { EventName, RouteMethod } from '@shadestack/tree'
import { addressOf } from './attributes'
import { RENDER_LIMITS, RenderLimitError, type RenderBudget } from './limits'
import { HANDLER_ATTRIBUTE, type ClientIslandData, type ResolvedNode, type StateType, type TemplateAction, type TemplateEvent, type TemplateValue } from './resolved'
import { evaluateLive, evaluateTemplate, type Handler, type LiveScope, type TemplateIssue } from './template'

/*
 * The client islands' runtime (decision 0017), shared by the four renderers: an island's state, what it shows for that
 * state (`view`), and its events' actions (decision 0014). The frameworks hold the state their own way (React's
 * `useSyncExternalStore`, Vue's refs, Svelte's runes; Astro patches the DOM itself) and render the view's nodes with
 * their own components; events are caught once on the island's wrapper (`listenIsland`) and run here, so every
 * framework runs exactly the same actions:
 * - `setState` and `toggleState` change the island's own declared state, with values of exactly its type;
 * - `navigate` goes only to a URL that passes the links' scheme allow-list, checked here before going;
 * - `submitForm` submits a form of the island, by its id;
 * - `callRoute` calls a plugin's public or user route through the caller's `callRoute` (`callUserRoute`, decision 0011);
 * - `playInteraction` asks the interactions' runtime (B5) to play one, with an event on the island.
 * An action that fails stops the ones after it and is reported with its code, never the values (decision 0019).
 */

export interface IslandOptions {
  /** Calls a plugin's public or user route: `callUserRoute(plugin, route, { method, body })` of `@shadestack/client`. */
  callRoute?: (plugin: string, route: string, options: { method: RouteMethod, body?: Record<string, PlainValue> }) => Promise<unknown>
  /** Goes to a checked URL. Default: `location.assign`. */
  navigate?: (url: string) => void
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
  /** Runs the `load` events, once, after the island is in the page. */
  start: (root?: Element) => Promise<void>
}

const scalar = (kind: 'text' | 'number' | 'boolean', value: unknown) =>
  kind === 'text' ? typeof value === 'string' : kind === 'number' ? typeof value === 'number' && Number.isFinite(value) : typeof value === 'boolean'

/** Whether `value` is exactly of the state's type (never nothing). */
export function fitsStateType(type: StateType, value: unknown): boolean {
  if (type.type === 'list') return Array.isArray(value) && value.length <= RENDER_LIMITS.items && value.every(item => scalar(type.items, item))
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

  const setState = (name: string, value: unknown) => {
    const type = Object.hasOwn(data.types, name) ? data.types[name] : undefined
    if (!type) throw new ExpressionError('structure', 'The island has no such state')
    if (!fitsStateType(type, value)) throw new ExpressionError(value === null || value === undefined ? 'empty' : 'type', 'The value does not fit the state')
    state = Object.freeze({ ...state, [name]: value as PlainValue })
    version++
    for (const listener of [...listeners]) listener()
  }

  const value = (template: TemplateValue, scope: LiveScope): unknown => 'live' in template ? evaluateLive(template, scope, runtime) : template.value

  const find = (handler: number, on: EventName, key?: string): { events: TemplateEvent[], scope: LiveScope } | null => {
    const entry = render().handlers[handler]
    if (!entry) return null
    const events = entry.events.filter(event => event.on === on && (event.key === undefined || event.key === key))
    return events.length ? { events, scope: entry.scope } : null
  }

  const run = async (actions: readonly TemplateAction[], scope: LiveScope, element: Element | undefined): Promise<void> => {
    for (const action of actions) {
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
          case 'callRoute': {
            if (!options.callRoute) throw new ExpressionError('context', 'This page can\'t call routes')
            const body: Record<string, PlainValue> = {}
            for (const [field, template] of Object.entries(action.body)) body[field] = value(template, { ...scope, state }) as PlainValue
            await options.callRoute(action.plugin, action.route, { method: action.method, ...(Object.keys(body).length ? { body } : {}) })
            break
          }
          case 'playInteraction':
            element?.closest('shade-island')?.dispatchEvent(new CustomEvent('shade:interaction', { bubbles: true, detail: { interaction: action.interaction } }))
            break
        }
      } catch (error) {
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
    start: async (root) => {
      if (started) return
      started = true
      const { handlers } = render()
      for (let index = 0; index < handlers.length; index++) {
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
