import { hasPageInteractions } from '@shadestack/interactions/present'
import type { HeadData, RenderResult } from '@shadestack/render'
import { connectIsland, createIsland, deferredIslands, isIconSvg, isScriptJson, reportRenderIssues, isWritableTag, writableAttributes, type Island, type ResolvedClientIsland, type ResolvedCode, type ResolvedNode } from '@shadestack/render/island'
import { defineComponent, h, inject, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useSSRContext, watch, type Component, type PropType, type VNodeChild } from 'vue'

/*
 * A page of the new website editor (decision 0017) in Vue and Nuxt, as render functions: the resolved tree of
 * `resolvePage` (`@shadestack/render`) as Vue elements, its client islands as components holding their state in a ref,
 * hydrated by Vue with the rest of the page. Text goes in as children, which Vue escapes; attributes as they were
 * checked; `innerHTML` only for an icon's SVG that passes `isIconSvg` (the icon set's own). An element whose tag can't
 * be written, an attribute whose name can't, or an icon that isn't the set's, is left out (`isWritableTag`,
 * `writableAttributes`, `isIconSvg`), as in every renderer. Server islands render inline, with the visitor the
 * page passed to `resolvePage` (deferred on a static page: `deferServerIslands`); a page rendered for a user
 * (`personal`) is sent with `Cache-Control: private, no-store`.
 */

/**
 * An element's attributes for Vue. Vue sets an input's `value` again on every render, which would put back a value
 * the tree wrote over what the visitor typed: a value the island's state doesn't set is written as the attribute
 * only (`^value`, the field's first value), as React's `defaultValue` does.
 */
function vueAttributes(node: ResolvedNode & { kind: 'element' }): Record<string, string | true> {
  const attributes = writableAttributes(node.attributes)
  if ((node.tag === 'input' || node.tag === 'textarea') && Object.hasOwn(attributes, 'value') && !node.bound?.includes('value')) {
    const { value, ...rest } = attributes
    return { ...rest, '^value': value! }
  }
  return attributes
}

/**
 * The frontend's code components (decision 0021), by name: the same names the page gives `resolvePage` as
 * `codeComponents`. Each is the frontend's own Vue component, given `node` (its properties) as a prop and its slots'
 * content as Vue slots of the same names.
 */
export type CodeComponents = Readonly<Record<string, Component<{ node: ResolvedCode }>>>

/** One resolved node as a Vue node. */
function renderNode(node: ResolvedNode, key: string | number, code?: CodeComponents): VNodeChild {
  switch (node.kind) {
    case 'text':
      return node.text
    case 'element':
      if (!isWritableTag(node.tag)) return null
      return h(node.tag, { ...vueAttributes(node), key: node.key ?? key }, node.children.map((child, index) => renderNode(child, index, code)))
    case 'server-island':
      return h('shade-island', { ...writableAttributes(node.attributes), key }, (node.children ?? []).map((child, index) => renderNode(child, index, code)))
    case 'client-island':
      // Keyed by the island: another island in the same place (the next page) is a new component.
      return h(ShadeClientIsland, { node, key: `island:${node.key}` })
    case 'icon':
      // The icon set's own SVG (`@shadestack/render`'s icons.ts), written as it is once `isIconSvg` says it is one.
      if (!isIconSvg(node.svg)) return null
      return h('shade-icon', { ...writableAttributes(node.attributes), key, innerHTML: node.svg })
    case 'code': {
      // One the frontend lacks renders nothing; in edit mode it stands in its wrapper with its markers.
      const component = code && Object.hasOwn(code, node.name) ? code[node.name]! : undefined
      const slots = Object.fromEntries(Object.entries(node.slots).map(([name, nodes]) => [name, () => nodes.map((child, index) => renderNode(child, index, code))]))
      const inner = component ? h(component, { node }, slots) : null
      return Object.keys(node.attributes).length ? h('shade-code', { ...writableAttributes(node.attributes), key }, [inner]) : inner
    }
  }
}

/**
 * A client island: its state in a ref, its view rendered by Vue, its events caught on its wrapper and run by
 * `@shadestack/render`'s islands' runtime (`@shadestack/render/island`: the runtime alone, never the resolver), its plugin
 * routes called with `callAccountRoute` (decision 0011, a chunk of its own loaded on the first call). New data for the same component (a refresh after a publish)
 * makes a new island: the old one stops listening, the new one starts.
 */
export const ShadeClientIsland = defineComponent({
  name: 'ShadeClientIsland',
  props: { node: { type: Object as PropType<ResolvedClientIsland>, required: true } },
  setup(props) {
    const make = (data: ResolvedClientIsland['island']) => createIsland(data, { callRoute: (plugin, route, options) => import('@shadestack/client/account').then(user => user.callAccountRoute(plugin, route, options)), solveChallenge: challenge => import('@shadestack/client/challenge').then(solver => solver.solveChallenge(challenge)) })
    const island = shallowRef<Island>(make(props.node.island))
    const version = shallowRef(island.value.version())
    const root = ref<HTMLElement | null>(null)
    // Runs in the browser once mounted (connectIsland), and again on the new island when its data changes.
    let stop = () => {}
    const connect = () => {
      stop()
      const current = island.value
      stop = root.value
        ? connectIsland(current, root.value, () => {
            version.value = current.version()
          })
        : () => {}
    }
    watch(() => props.node.island, (data) => {
      island.value = make(data)
      version.value = island.value.version()
      if (root.value) connect()
    })
    onMounted(() => {
      connect()
      void import('@shadestack/render/dom').then(dom => dom.defineWidgets())
    })
    onBeforeUnmount(() => stop())
    return () => {
      void version.value
      return h('shade-island', { ...writableAttributes(props.node.attributes), ref: root }, island.value.view().map((child, index) => renderNode(child, index)))
    }
  }
})

/**
 * The app's base path, where the island route is (`<base>shade-island`): provided by the module's plugin from
 * `app.baseURL`; without it, the origin's root.
 */
export const SHADE_BASE = 'shade:base'

/** The response's header for a page that is the visitor's own, through the request Nuxt is rendering. */
function noStore(): void {
  const context = useSSRContext() as { event?: { node?: { res?: { setHeader?: (name: string, value: string) => void } } } } | undefined
  context?.event?.node?.res?.setHeader?.('cache-control', 'private, no-store')
}

/**
 * A page's interactions (decision 0015) running in the browser: the runtime is loaded once the page is mounted, given
 * the interactions as data and started as with every framework (`bootPageInteractions`); again with new ones (a run
 * loaded after a newer start never boots), stopped when the page goes. Renders nothing.
 */
const ShadeInteractions = defineComponent({
  name: 'ShadeInteractions',
  props: { interactions: { type: Object as PropType<object>, required: true } },
  setup(props) {
    let stop = () => {}
    let current = 0
    const start = () => {
      stop()
      stop = () => {}
      const run = ++current
      void import('@shadestack/interactions/runtime').then((runtime) => {
        if (run === current) stop = runtime.bootPageInteractions({ interactions: props.interactions })
      })
    }
    onMounted(start)
    watch(() => props.interactions, start)
    onBeforeUnmount(() => {
      current++
      stop()
    })
    return () => null
  }
})

/**
 * The page: `<ShadeTree :result="resolvePage(…)" />`. Link `@shadestack/render/render.css` once. Code components
 * (decision 0021): pass the frontend's components by name as `code`.
 */
export const ShadeTree = defineComponent({
  name: 'ShadeTree',
  props: {
    result: { type: Object as PropType<Pick<RenderResult, 'nodes'> & Partial<Pick<RenderResult, 'personal' | 'issues'>>>, required: true },
    code: { type: Object as PropType<CodeComponents>, default: undefined },
    /** The page's interactions, as the content API gives them: they run in the browser. */
    // Kept: Vue takes `type: null` for a prop of any value, which its types only accept through a cast.
    interactions: { type: null as unknown as PropType<unknown>, required: false }
  },
  setup(props) {
    // Rendered for a user: never for a shared cache.
    if (typeof window === 'undefined' && props.result.personal) noStore()
    // What the render left out and why, for whoever runs the site (on the server, once per issue).
    reportRenderIssues(props.result)
    // Deferred server islands (decision 0017): filled once mounted, and again for a new result, under the app's base path.
    const base = inject<string>(SHADE_BASE, '')
    const loadIslands = () => {
      if (deferredIslands(props.result.nodes).length) void import('@shadestack/render/server-islands').then(loader => loader.loadServerIslands({ base }))
    }
    onMounted(() => {
      void import('@shadestack/render/dom').then(dom => dom.defineWidgets())
      loadIslands()
    })
    watch(() => props.result, () => void nextTick(loadIslands))
    return () => [...props.result.nodes.map((node, index) => renderNode(node, index, props.code)), ...(hasPageInteractions(props.interactions) ? [h(ShadeInteractions, { interactions: props.interactions })] : [])]
  }
})

/** What `useHead` takes: `useHead(shadeHead(headData(…)))`, Nuxt's own head API. */
export interface ShadeHeadInput {
  title: string
  htmlAttrs?: { lang: string }
  meta: { name?: string, property?: string, content: string }[]
  link: { rel: string, href: string, hreflang?: string }[]
  /** The page's structured data: `scriptJson`'s output, which nothing can end, as the script's text; one that isn't (`isScriptJson`) is left out. */
  script?: { type: 'application/ld+json', innerHTML: string }[]
}

/** The head data (`headData` of `@shadestack/render`) for Nuxt's `useHead`. */
export function shadeHead(head: HeadData): ShadeHeadInput {
  const jsonLd = (head.jsonLd ?? []).filter(isScriptJson)
  return {
    title: head.title,
    ...(head.language ? { htmlAttrs: { lang: head.language } } : {}),
    meta: head.meta.map(entry => ({ ...entry })),
    link: head.links.map(link => ({ ...link })),
    ...(jsonLd.length ? { script: jsonLd.map(json => ({ type: 'application/ld+json' as const, innerHTML: json })) } : {})
  }
}
