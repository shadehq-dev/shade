import type { PlainValue } from '@shadestack/expressions'
import type { IslandNode } from '@shadestack/tree'
import { fitsStateType } from './island.ts'
import { ISLAND_ATTRIBUTE, type AttributeValues, type ClientIslandData, type ResolvedNode, type StateType, type TemplateNode } from './resolved.ts'
import { visitorValue, type Ctx, type IslandContext, type Resolver } from './resolver.ts'

const stateTypeOf = (declaration: NonNullable<IslandNode['state']>[string]): StateType =>
  declaration.type === 'list'
    ? { type: 'list', items: declaration.items ?? 'text' }
    : declaration.type === 'answer' || declaration.type === 'account' || declaration.type === 'socket' ? { type: declaration.type } : { type: declaration.type, ...(declaration.kept ? { kept: declaration.kept } : {}) }

export function resolveIsland(r: Resolver, node: IslandNode, ctx: Ctx): TemplateNode[] {
  const { input, serverIslands, payloads, islands, report, marks, resolveValue, spendValue, resolveNodes } = r
  if (ctx.island) {
    report(ctx, node.id, { code: 'island', reason: 'Islands don\'t nest' })
    return []
  }
  const key = [...ctx.path, node.id].join('/')
  const attributes: AttributeValues = { [ISLAND_ATTRIBUTE]: key, ...marks(ctx, node.id) }
  if (node.render === 'server') {
    if (node.state && Object.keys(node.state).length) report(ctx, node.id, { code: 'state', reason: 'A server island holds no state' })
    const deferred = serverIslands === 'defer'
    const island: IslandContext = { render: 'server', frame: ctx.frame, deferred, states: {}, visitorFields: new Set(), translations: new Set() }
    const inner: Ctx = deferred
      ? { ...ctx, island, live: new Set([...ctx.live, 'visitor']) }
      : { ...ctx, island, values: { ...ctx.values, visitor: visitorValue(input.edit ? null : input.visitor) } }
    const template = resolveNodes(node.children, inner)
    if (!deferred) {
      // Rendered for a user: the page is theirs, never for a shared cache.
      if (!input.edit && input.visitor) r.state.personal = true
      return [{ kind: 'server-island', key, attributes, children: template as ResolvedNode[] }]
    }
    payloads.set(key, {
      key,
      template,
      visitorFields: [...island.visitorFields].sort(),
      locale: input.locale,
      ...(input.timeZone ? { timeZone: input.timeZone } : {}),
      ...islandTranslations(r, island)
    })
    return [{ kind: 'server-island', key, attributes, children: null }]
  }

  const states: Record<string, StateType> = {}
  const state: Record<string, PlainValue> = {}
  for (const [name, declaration] of Object.entries(node.state ?? {})) {
    const type = stateTypeOf(declaration)
    // What a socket heard starts closed, whatever the page: nothing listens until the browser runs the island.
    const initial = declaration.type === 'socket' ? { kind: 'static' as const, value: { status: 'closed', count: 0, type: '' } } : resolveValue(declaration.initial, ctx, node.id, `state.${name}`)
    if (initial.kind !== 'static' || !fitsStateType(type, initial.value)) {
      if (initial.kind !== 'failed') report(ctx, node.id, { code: 'state', place: `state.${name}`, reason: `The first value of ${name} is not ${type.type === 'list' ? `a list of ${type.items}` : type.type === 'answer' ? 'nothing' : type.type}` })
      return []
    }
    states[name] = type
    state[name] = initial.value as PlainValue
    spendValue(initial.value)
  }
  const island: IslandContext = { render: 'client', frame: ctx.frame, deferred: false, states, visitorFields: new Set(), translations: new Set() }
  const inner: Ctx = { ...ctx, island, live: new Set([...ctx.live, 'state']) }
  const template = resolveNodes(node.children, inner)
  const data: ClientIslandData = {
    key,
    state,
    types: states,
    template,
    locale: input.locale,
    ...(input.timeZone ? { timeZone: input.timeZone } : {}),
    ...islandTranslations(r, island)
  }
  islands.push(data)
  return [{ kind: 'client-island', key, attributes, island: data }]
}

function islandTranslations(r: Resolver, island: IslandContext): { translations?: Record<string, string> } {
  const all = r.input.translations ?? {}
  if (island.translations === 'all') return { translations: { ...all } }
  const picked: Record<string, string> = {}
  for (const key of island.translations) if (Object.hasOwn(all, key)) picked[key] = all[key]!
  return Object.keys(picked).length ? { translations: picked } : {}
}
