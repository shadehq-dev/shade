import { callVisitorRoute } from '@shadecms/client'
import { createIsland, listenIsland, type HeadData, type RenderResult, type ResolvedClientIsland, type ResolvedNode } from '@shadecms/render'
import { defineComponent, h, onBeforeUnmount, onMounted, ref, shallowRef, type PropType, type VNodeChild } from 'vue'

/*
 * A page of the new website editor (decision 0063) in Vue and Nuxt, as render functions: the resolved tree of
 * `resolvePage` (`@shadecms/render`) as Vue elements, its client islands as components holding their state in a ref,
 * hydrated by Vue with the rest of the page. Text goes in as children, which Vue escapes; attributes as they were
 * checked; never `innerHTML`. Server islands render inline, with the visitor the page passed to `resolvePage`.
 */

/** One resolved node as a Vue node. */
function renderNode(node: ResolvedNode, key: string | number): VNodeChild {
  switch (node.kind) {
    case 'text':
      return node.text
    case 'element': {
      const attributes = Object.fromEntries(Object.entries(node.attributes).filter(([name]) => !/^on/i.test(name)))
      return h(node.tag, { ...attributes, key: node.key ?? key }, node.children.map((child, index) => renderNode(child, index)))
    }
    case 'server-island':
      return h('shade-island', { ...node.attributes, key }, (node.children ?? []).map((child, index) => renderNode(child, index)))
    case 'client-island':
      return h(ShadeClientIsland, { node, key })
  }
}

/**
 * A client island: its state in a ref, its view rendered by Vue, its events caught on its wrapper and run by
 * `@shadecms/render`'s islands' runtime, its plugin routes called with `callVisitorRoute` (decision 0053).
 */
export const ShadeClientIsland = defineComponent({
  name: 'ShadeClientIsland',
  props: { node: { type: Object as PropType<ResolvedClientIsland>, required: true } },
  setup(props) {
    const island = createIsland(props.node.island, { callRoute: (plugin, route, options) => callVisitorRoute(plugin, route, options) })
    const version = shallowRef(island.version())
    const root = ref<HTMLElement | null>(null)
    let stop = () => {}
    const unsubscribe = island.subscribe(() => {
      version.value = island.version()
    })
    onMounted(() => {
      if (!root.value) return
      stop = listenIsland(root.value, island)
      void island.start(root.value)
      void import('@shadecms/render/dom').then(dom => dom.defineWidgets())
    })
    onBeforeUnmount(() => {
      stop()
      unsubscribe()
    })
    return () => {
      void version.value
      return h('shade-island', { ...props.node.attributes, ref: root }, island.view().map((child, index) => renderNode(child, index)))
    }
  }
})

/** The page: `<ShadeTree :result="resolvePage(…)" />`. Link `@shadecms/render/render.css` once. */
export const ShadeTree = defineComponent({
  name: 'ShadeTree',
  props: { result: { type: Object as PropType<Pick<RenderResult, 'nodes'>>, required: true } },
  setup(props) {
    onMounted(() => {
      void import('@shadecms/render/dom').then(dom => dom.defineWidgets())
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
}

/** The head data (`headData` of `@shadecms/render`) for Nuxt's `useHead`. */
export function shadeHead(head: HeadData): ShadeHeadInput {
  return {
    title: head.title,
    ...(head.language ? { htmlAttrs: { lang: head.language } } : {}),
    meta: head.meta.map(entry => ({ ...entry })),
    link: head.links.map(link => ({ ...link }))
  }
}
