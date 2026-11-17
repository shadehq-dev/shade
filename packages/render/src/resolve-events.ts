import { isRecord, LINK_SCHEMES } from '@shadestack/expressions'
import { ACCOUNT_STEPS, eventTagProblem, InteractionId, LOAD_ACTIONS, PluginName, RoutePath, SocketPath, type Action, type ElementNode, type EventHandler } from '@shadestack/tree'
import { addressOf } from './attributes.ts'
import type { TemplateAction, TemplateEvent, TemplateValue } from './resolved.ts'
import type { Ctx, IslandContext, Resolver } from './resolver.ts'

export function resolveEvents(r: Resolver, node: ElementNode, ctx: Ctx): TemplateEvent[] {
  const { report } = r
  const island = ctx.island
  if (!island || island.render !== 'client' || island.frame !== ctx.frame) {
    report(ctx, node.id, { code: 'event', reason: 'Events are answered only inside a client island of the same tree' })
    return []
  }
  const out: TemplateEvent[] = []
  const withEvent: Ctx = { ...ctx, live: new Set([...ctx.live, 'event']) }
  for (const handler of node.events!) {
    const problem = eventTagProblem(node.tag, handler.on)
    if (problem) {
      report(ctx, node.id, { code: 'event', reason: problem })
      continue
    }
    const actions = resolveActions(r, handler, node.id, withEvent, island)
    if (actions) out.push({ on: handler.on, ...(handler.key ? { key: handler.key } : {}), actions })
  }
  return out
}

/** An event's actions, or null when one can't run (then none of them do). */
function resolveActions(r: Resolver, handler: EventHandler, nodeId: string, ctx: Ctx, island: IslandContext): TemplateAction[] | null {
  const { input, runtime, attributeContext, report, templateValue } = r
  const out: TemplateAction[] = []
  const refuse = (reason: string) => {
    report(ctx, nodeId, { code: 'event', place: `events.${handler.on}`, reason })
    return null
  }
  for (const action of handler.actions as Action[]) {
    const name = action.action === 'callRoute' ? `callRoute ${action.method}` : action.action === 'account' ? `account ${action.step}` : action.action
    if (handler.on === 'load' && !LOAD_ACTIONS.has(name)) return refuse(`${name} can't run when the island loads`)
    switch (action.action) {
      case 'setState': {
        if (!Object.hasOwn(island.states, action.state)) return refuse(`There is no state ${action.state}`)
        if (island.states[action.state]!.type === 'answer') return refuse(`${action.state} keeps a route's answer`)
        if (island.states[action.state]!.type === 'account') return refuse(`${action.state} keeps who is signed in`)
        if (island.states[action.state]!.type === 'socket') return refuse(`${action.state} keeps what a socket heard`)
        const value = templateValue(action.value, ctx, nodeId, `events.${handler.on}`)
        if (!value) return null
        out.push({ action: 'setState', state: action.state, value })
        break
      }
      case 'toggleState': {
        if (!Object.hasOwn(island.states, action.state) || island.states[action.state]!.type !== 'boolean') return refuse(`There is no on/off state ${action.state}`)
        out.push(action)
        break
      }
      case 'navigate': {
        if (action.to.kind === 'literal') {
          try {
            if (!runtime.url(action.to.value, LINK_SCHEMES)) return refuse('A link needs an address')
          } catch {
            return refuse('The address is not allowed')
          }
          out.push({ action: 'navigate', to: { value: action.to.value } })
          break
        }
        const to = templateValue(action.to.expression, ctx, nodeId, `events.${handler.on}`)
        if (!to) return null
        if ('value' in to && isRecord(to.value)) {
          // A link field's value known now: its address, resolved here (the browser can't resolve an entry's).
          try {
            const address = runtime.url(addressOf(to.value, attributeContext), LINK_SCHEMES)
            if (!address) return refuse('A link needs an address')
            out.push({ action: 'navigate', to: { value: address } })
          } catch {
            return refuse('The address is not allowed')
          }
          break
        }
        out.push({ action: 'navigate', to })
        break
      }
      case 'submitForm':
        out.push(action)
        break
      case 'sendForm': {
        if (!Object.hasOwn(island.states, action.status) || island.states[action.status]!.type !== 'text') return refuse(`There is no text state ${action.status}`)
        out.push({ action: 'sendForm', ...(action.form !== undefined ? { form: action.form } : {}), to: action.to, status: action.status, ...(input.pageId ? { page: input.pageId } : {}) })
        break
      }
      case 'copyText': {
        if (action.status !== undefined && (!Object.hasOwn(island.states, action.status) || island.states[action.status]!.type !== 'text')) return refuse(`There is no text state ${action.status}`)
        const text = templateValue(action.text, ctx, nodeId, `events.${handler.on}`)
        if (!text) return null
        out.push({ action: 'copyText', text, ...(action.status !== undefined ? { status: action.status } : {}) })
        break
      }
      case 'searchSite': {
        const results = Object.hasOwn(island.states, action.results) ? island.states[action.results] : undefined
        if (results?.type !== 'list' || results.items !== 'searchResult') return refuse(`There is no list of search results ${action.results}`)
        const query = templateValue(action.query, ctx, nodeId, `events.${handler.on}`)
        if (!query) return null
        out.push({ action: 'searchSite', query, results: action.results })
        break
      }
      case 'callRoute': {
        if (!PluginName.safeParse(action.plugin).success || !RoutePath.safeParse(action.route).success) return refuse('The route is not a plugin\'s visitor route')
        const typeOf = (name: string) => Object.hasOwn(island.states, name) ? island.states[name]!.type : undefined
        if (action.result !== undefined && typeOf(action.result) !== 'answer') return refuse(`There is no answer state ${action.result}`)
        if (action.status !== undefined && typeOf(action.status) !== 'text') return refuse(`There is no text state ${action.status}`)
        let repeat: { every: number, while: TemplateValue, realtime?: true } | undefined
        if (action.repeat) {
          const condition = templateValue(action.repeat.while, ctx, nodeId, `events.${handler.on}`)
          if (!condition) return null
          repeat = { every: action.repeat.every, while: condition, ...(action.repeat.realtime ? { realtime: true as const } : {}) }
        }
        const query: Record<string, TemplateValue> = {}
        const body: Record<string, TemplateValue> = {}
        for (const [into, fields] of [[query, action.query], [body, action.body]] as const) {
          for (const [field, expression] of Object.entries(fields ?? {})) {
            const value = templateValue(expression, ctx, nodeId, `events.${handler.on}`)
            if (!value) return null
            into[field] = value
          }
        }
        out.push({
          action: 'callRoute',
          plugin: action.plugin,
          route: action.route,
          method: action.method,
          query,
          body,
          ...(action.form !== undefined ? { form: action.form } : {}),
          ...(action.idempotent ? { idempotent: true as const } : {}),
          ...(repeat ? { repeat } : {}),
          ...(action.result !== undefined ? { result: action.result } : {}),
          ...(action.status !== undefined ? { status: action.status } : {})
        })
        break
      }
      case 'account': {
        const typeOf = (state: string) => Object.hasOwn(island.states, state) ? island.states[state]!.type : undefined
        if (!(ACCOUNT_STEPS as readonly string[]).includes(action.step)) return refuse('There is no such account step')
        if (typeOf(action.status) !== 'text') return refuse(`There is no text state ${action.status}`)
        if (action.user !== undefined && typeOf(action.user) !== 'account') return refuse(`There is no account state ${action.user}`)
        out.push({
          action: 'account',
          step: action.step,
          status: action.status,
          ...(action.user !== undefined ? { user: action.user } : {}),
          ...(action.form !== undefined ? { form: action.form } : {})
        })
        break
      }
      case 'listenSocket': {
        const typeOf = (state: string) => Object.hasOwn(island.states, state) ? island.states[state]!.type : undefined
        if (!PluginName.safeParse(action.plugin).success || !SocketPath.safeParse(action.path).success) return refuse('The socket is not one a plugin gives visitors')
        if (typeOf(action.socket) !== 'socket') return refuse(`There is no socket state ${action.socket}`)
        const params: Record<string, TemplateValue> = {}
        for (const [name, expression] of Object.entries(action.params ?? {})) {
          const value = templateValue(expression, ctx, nodeId, `events.${handler.on}`)
          if (!value) return null
          params[name] = value
        }
        // What runs after a message: the same checks and resolving as on load, and never a socket again.
        if (action.then?.some(then => then.action === 'listenSocket' || then.action === 'sendSocket')) return refuse('A socket does not open or send on a socket after a message')
        const then = action.then ? resolveActions(r, { on: 'load', actions: action.then }, nodeId, ctx, island) : []
        if (!then) return null
        out.push({ action: 'listenSocket', plugin: action.plugin, path: action.path, socket: action.socket, params, then })
        break
      }
      case 'sendSocket': {
        if (!Object.hasOwn(island.states, action.socket) || island.states[action.socket]!.type !== 'socket') return refuse(`There is no socket state ${action.socket}`)
        const data: Record<string, TemplateValue> = {}
        for (const [name, expression] of Object.entries(action.data ?? {})) {
          const value = templateValue(expression, ctx, nodeId, `events.${handler.on}`)
          if (!value) return null
          data[name] = value
        }
        out.push({ action: 'sendSocket', socket: action.socket, type: action.type, data })
        break
      }
      case 'playInteraction':
        if (!InteractionId.safeParse(action.interaction).success) return refuse('The interaction is not known')
        // Its tree, so the runtime plays this tree's interaction of that name (a component's may share it).
        out.push({ action: 'playInteraction', interaction: action.interaction, tree: ctx.frame.treeId })
        break
    }
  }
  return out
}
