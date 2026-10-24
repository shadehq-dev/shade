import { bindItem, expandTemplate, type BlockTemplates } from '@shadestack/core/blocks'
import type { BlockNode, DataResult } from '@shadestack/core/schema'

/*
 * What every framework's block renderer does the same way (decision 0017): fill in blocks built from existing blocks,
 * and say which block the visual editor selects. A renderer walks the result and picks a component per `type`.
 */

/** A block ready to render: a template's blocks are expanded, and `selectId` is set where the editor may select. */
export interface RenderBlock {
  id: string
  type: string
  variant: string | undefined
  props: Record<string, unknown>
  children: RenderBlock[]
  /**
   * In the preview: the id the editor selects when this block is clicked (wrap it in an element with
   * `data-block-id`). Undefined outside the preview, and for blocks inside a template (the template block is one
   * block for the editor).
   */
  selectId?: string
}

export interface PrepareOptions {
  /** `PublishedSiteData.blockTemplates`. */
  templates?: BlockTemplates
  /** True on the preview route: blocks are marked for the editor. */
  preview?: boolean
  /** The items of the page's data blocks by block id: a List block's children repeat for each (`#item` blocks). */
  data?: Record<string, DataResult>
}

function prepare(nodes: readonly BlockNode[], options: PrepareOptions, mark: boolean): RenderBlock[] {
  return nodes.map((node) => {
    const template = options.templates?.[node.type]
    if (template) {
      // A block built from existing blocks renders as its template's blocks; the editor selects the whole.
      return {
        id: node.id,
        type: '#template',
        variant: undefined,
        props: {},
        children: prepare(expandTemplate(node, template), options, false),
        ...(mark ? { selectId: node.id } : {})
      }
    }
    // A List: its blocks once per item of its source, with the item's values bound in (`#item` blocks, `<li>`).
    const listItems = node.type === 'list' ? options.data?.[node.id]?.items ?? [] : null
    const children = listItems
      ? listItems.map((item, index) => ({ id: `${node.id}#${index}`, type: '#item', variant: undefined, props: {}, children: prepare(bindItem(node.children ?? [], item), options, false) }))
      : prepare(node.children ?? [], options, mark)
    return {
      id: node.id,
      type: node.type,
      variant: node.variant,
      props: node.props,
      children,
      ...(mark ? { selectId: node.id } : {})
    }
  })
}

/**
 * A page's blocks (`PublishedPage.content`) ready to render. A block built from existing blocks becomes a `#template`
 * block whose children are its template's blocks with its values filled in.
 */
export function prepareBlocks(nodes: readonly BlockNode[], options: PrepareOptions = {}): RenderBlock[] {
  return prepare(nodes, options, options.preview === true)
}
