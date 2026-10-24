import { blockHtml, htmlContext, layoutElement, prepareBlocks, type BlockNode, type DataResult, type HtmlContext, type PublishedMedia, type PublishedPage, type PublishedSiteData, type RenderBlock } from '@shadestack/client'
import { connectPreview } from '@shadestack/client/preview'
import { defineComponent, h, nextTick, onBeforeUnmount, onMounted, ref, type Component, type PropType, type VNode, type VNodeChild } from 'vue'

/*
 * SHADE's blocks for Vue and Nuxt (decision 0017), as render functions: no compiler needed. The content blocks come
 * from `blockHtml` (style them with `@shadestack/client/blocks.css`), the layout blocks are elements around their
 * children, and a site's own `components` render any type it wants to render itself (they get `block` and `context`
 * as props and the child blocks as their default slot).
 */

/** A site's own components by block type, replacing SHADE's default rendering for those types. */
export type ShadeComponents = Partial<Record<string, Component>>

type Page = Pick<PublishedPage, 'content' | 'media' | 'links' | 'locale'>
type Site = Pick<PublishedSiteData, 'links' | 'blockTemplates'>

const marks = (block: RenderBlock) => (block.selectId ? { 'data-block-id': block.selectId, 'data-block-type': block.type, 'style': 'display:contents' } : null)

function renderBlock(block: RenderBlock, context: HtmlContext, components: ShadeComponents | undefined): VNodeChild {
  const children = () => block.children.map(child => renderBlock(child, context, components))
  const Own = components?.[block.type]
  let content: VNodeChild
  if (Own) {
    content = h(Own, { key: block.id, block, context }, { default: children })
  } else if (block.type === '#template') {
    content = children()
  } else {
    const layout = layoutElement(block, context)
    if (layout) {
      // A section's image goes first, its children in its inner element (the markup of SHADE's Astro components).
      const background = layout.background ? [h('div', { class: 'shade-section__background', innerHTML: layout.background })] : []
      content = layout.html !== undefined
        ? h(layout.tag, { key: block.id, ...layout.attrs, innerHTML: layout.html })
        : h(layout.tag, { key: block.id, ...layout.attrs }, [...background, ...(layout.inner ? [h(layout.inner.tag, layout.inner.attrs, children())] : children())])
    } else {
      const html = blockHtml(block, context)
      if (html === null) return null
      // One element: in the preview it also carries the editor's mark.
      return h('div', { key: block.id, class: 'shade-block', ...marks(block), innerHTML: html })
    }
  }
  const marked = marks(block)
  return marked ? h('div', { key: block.id, ...marked }, content as VNode[]) : content
}

const blocksProps = {
  page: { type: Object as PropType<Page>, required: true },
  site: { type: Object as PropType<Site>, required: true },
  /** The blocks to render instead of the page's (the preview's unsaved content). */
  blocks: { type: Array as PropType<BlockNode[]>, default: undefined },
  /** Media added since the page was read (the preview's). */
  media: { type: Object as PropType<Record<string, PublishedMedia>>, default: undefined },
  /** True on the preview route: blocks are marked for SHADE's visual editor. */
  preview: { type: Boolean, default: false },
  /** The items of the page's data blocks (List, Cards) by block id, as the site resolved them. */
  data: { type: Object as PropType<Record<string, DataResult>>, default: undefined },
  /** The page's path in each visible language, for the Language switcher. */
  alternates: { type: Object as PropType<Record<string, string>>, default: undefined },
  /** Lucide icons for the Features block: `iconsFrom(icons)` with `icons` from `@iconify-json/lucide`. */
  icon: { type: Function as PropType<(name: string) => string | null>, default: undefined },
  components: { type: Object as PropType<ShadeComponents>, default: undefined }
} as const

/**
 * A page's blocks. Blocks that need data SHADE's Astro site resolves itself (forms, data blocks, personal blocks,
 * search) render nothing unless the site gives a component for them.
 */
export const ShadeBlocks = defineComponent({
  name: 'ShadeBlocks',
  props: blocksProps,
  setup(props) {
    return () => {
      const context: HtmlContext = htmlContext({ page: { ...props.page, content: props.blocks ?? props.page.content }, site: props.site, media: props.media, data: props.data, alternates: props.alternates, icon: props.icon })
      return prepareBlocks(props.blocks ?? props.page.content, { templates: props.site.blockTemplates, preview: props.preview, data: props.data })
        .map(block => renderBlock(block, context, props.components))
    }
  }
})

/**
 * The draft page in SHADE's visual editor: renders ShadeBlocks with the editor's marks and connects the preview bridge,
 * so the editor's unsaved changes show at once. Use it on the site's preview route, with the page read by
 * `client.preview(token)` (the token is in the route's `?token=`).
 */
export const ShadePreview = defineComponent({
  name: 'ShadePreview',
  props: {
    page: { type: Object as PropType<Page & { id: string }>, required: true },
    site: { type: Object as PropType<Site>, required: true },
    /** The SHADE admin's origin, the only one allowed to talk to the preview. */
    adminOrigin: { type: String, required: true },
    /** The layout editor's unsaved header or footer: the site renders its own header and footer, so it shows them. */
    onLayout: { type: Function as PropType<(layout: { navigation?: unknown, footer?: unknown }, token: string | null) => Promise<void> | void>, default: undefined },
    data: blocksProps.data,
    alternates: blocksProps.alternates,
    icon: blocksProps.icon,
    components: { type: Object as PropType<ShadeComponents>, default: undefined }
  },
  setup(props) {
    const content = ref<BlockNode[] | null>(null)
    const media = ref<Record<string, PublishedMedia>>({})
    let stop = () => {}
    onMounted(() => {
      stop = connectPreview({
        adminOrigin: props.adminOrigin,
        pageId: props.page.id,
        async onUpdate(next, added) {
          content.value = next
          media.value = { ...media.value, ...added }
          // Let Vue render before the bridge redraws its outlines.
          await nextTick()
        },
        ...(props.onLayout ? { onLayout: props.onLayout } : {})
      }).stop
    })
    onBeforeUnmount(() => stop())
    return () => h(ShadeBlocks, { page: props.page, site: props.site, blocks: content.value ?? props.page.content, media: media.value, preview: true, data: props.data, alternates: props.alternates, icon: props.icon, ...(props.components ? { components: props.components } : {}) })
  }
})
