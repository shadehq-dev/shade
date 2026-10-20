import { callVisitorRoute } from '@shadestack/client/visitor'
import type { HeadData, RenderResult } from '@shadestack/render'
import { createIsland, isScriptJson, isWritableTag, listenIsland, writableAttributes, type Island, type ResolvedClientIsland, type ResolvedNode } from '@shadestack/render/island'
import { defineComponent, h, onBeforeUnmount, onMounted, ref, shallowRef, useSSRContext, watch, type PropType, type VNodeChild } from 'vue'

/*
 * A page of the new website editor (decision 0017) in Vue and Nuxt, as render functions: the resolved tree of
 * `resolvePage` (`@shadestack/render`) as Vue elements, its client islands as components holding their state in a ref,
 * hydrated by Vue with the rest of the page. Text goes in as children, which Vue escapes; attributes as they were
 * checked; never `innerHTML`. An element whose tag can't be written, or an attribute whose name can't, is left out
 * (`isWritableTag`, `writableAttributes`), as in every renderer. Server islands render inline, with the visitor the
 * page passed to `resolvePage`; a page rendered for a signed-in visitor (`personal`) is sent with
 * `Cache-Control: private, no-store`.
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

/** One resolved node as a Vue node. */
function renderNode(node: ResolvedNode, key: string | number): VNodeChild {
  switch (node.kind) {
    case 'text':
      return node.text
    case 'element':
      if (!isWritableTag(node.tag)) return null
      return h(node.tag, { ...vueAttributes(node), key: node.key ?? key }, node.children.map((child, index) => renderNode(child, index)))
    case 'server-island':
      return h('shade-island', { ...writableAttributes(node.attributes), key }, (node.children ?? []).map((child, index) => renderNode(child, index)))
    case 'client-island':
      // Keyed by the island: another island in the same place (the next page) is a new component.
      return h(ShadeClientIsland, { node, key: `island:${node.key}` })
  }
}

/**
 * A client island: its state in a ref, its view rendered by Vue, its events caught on its wrapper and run by
 * `@shadestack/render`'s islands' runtime (`@shadestack/render/island`: the runtime alone, never the resolver), its plugin
 * routes called with `callVisitorRoute` (decision 0011). New data for the same component (a refresh after a publish)
 * makes a new island: the old one stops listening, the new one starts.
 */
export const ShadeClientIsland = defineComponent({
  name: 'ShadeClientIsland',
  props: { node: { type: Object as PropType<ResolvedClientIsland>, required: true } },
  setup(props) {
    const make = (data: ResolvedClientIsland['island']) => createIsland(data, { callRoute: (plugin, route, options) => callVisitorRoute(plugin, route, options) })
    const island = shallowRef<Island>(make(props.node.island))
    const version = shallowRef(island.value.version())
    const root = ref<HTMLElement | null>(null)
    let mounted = false
    let stop = () => {}
    let unsubscribe = () => {}
    const attach = (current: Island) => {
      unsubscribe = current.subscribe(() => {
        version.value = current.version()
      })
      if (!mounted || !root.value) return
      stop = listenIsland(root.value, current)
      void current.start(root.value)
    }
    const detach = () => {
      stop()
      unsubscribe()
      stop = () => {}
      unsubscribe = () => {}
    }
    attach(island.value)
    watch(() => props.node.island, (data) => {
      detach()
      island.value = make(data)
      version.value = island.value.version()
      attach(island.value)
    })
    onMounted(() => {
      mounted = true
      detach()
      attach(island.value)
      void import('@shadestack/render/dom').then(dom => dom.defineWidgets())
    })
    onBeforeUnmount(detach)
    return () => {
      void version.value
      return h('shade-island', { ...writableAttributes(props.node.attributes), ref: root }, island.value.view().map((child, index) => renderNode(child, index)))
    }
  }
})

/** The response's header for a page that is the visitor's own, through the request Nuxt is rendering. */
function noStore(): void {
  const context = useSSRContext() as { event?: { node?: { res?: { setHeader?: (name: string, value: string) => void } } } } | undefined
  context?.event?.node?.res?.setHeader?.('cache-control', 'private, no-store')
}

/** The page: `<ShadeTree :result="resolvePage(…)" />`. Link `@shadestack/render/render.css` once. */
export const ShadeTree = defineComponent({
  name: 'ShadeTree',
  props: { result: { type: Object as PropType<Pick<RenderResult, 'nodes'> & Partial<Pick<RenderResult, 'personal'>>>, required: true } },
  setup(props) {
    // Rendered for a signed-in visitor: never for a shared cache.
    if (typeof window === 'undefined' && props.result.personal) noStore()
    onMounted(() => {
      void import('@shadestack/render/dom').then(dom => dom.defineWidgets())
    })
    return () => props.result.nodes.map((node, index) => renderNode(node, index))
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
