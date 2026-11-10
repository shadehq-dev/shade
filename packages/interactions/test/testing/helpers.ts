import { emptyStyleSheet, hex, px, validateStyles, type StyleSheet } from '@shadestack/styles'
import { SCHEMA_VERSION, validateTree, WIDGETS, type AttributeLiteral, type ElementNode, type NodeTree, type TreeNode, type WidgetName } from '@shadestack/tree'
import type { Interaction, SiteInteractions } from '../../src/model.ts'

// Builders for the package's tests: a page tree, the site's styles and interactions on them.

const literal = <T>(value: T) => ({ kind: 'literal' as const, value })
const text = (id: string, value: string): TreeNode => ({ id, type: 'text', value: literal({ en: value }) })

export function el(id: string, tag: string, attributes: Record<string, AttributeLiteral> = {}, children?: TreeNode[]): ElementNode {
  const wrapped = Object.fromEntries(Object.entries(attributes).map(([name, value]) => [name, literal(value)]))
  return { id, type: 'element', tag, ...(Object.keys(wrapped).length ? { attributes: wrapped } : {}), ...(children ? { children } : {}) }
}

/** A page: a hero with a title, a link, a button, a card and the controls a click may or may not take; and `extra` after it. */
export function pageTree(extra: TreeNode[] = []): NodeTree {
  const input: NodeTree = {
    version: SCHEMA_VERSION,
    nodes: [
      el('hero', 'section', {}, [
        el('title', 'h1', {}, [text('titleText', 'Welcome')]),
        el('cta', 'a', { href: '/contact' }, [text('ctaText', 'Contact')]),
        el('menuButton', 'button', { type: 'button' }, [text('menuText', 'Menu')]),
        el('panel', 'div', {}, [text('panelText', 'Panel')]),
        el('card', 'article', {}, [el('cardImage', 'div', {}, [text('cardText', 'Card')])]),
        el('plainLink', 'a', {}, [text('plainText', 'No address')]),
        el('details', 'details', {}, [el('summary', 'summary', {}, [text('summaryText', 'More')])]),
        el('agree', 'input', { type: 'checkbox', name: 'agree' }),
        el('email', 'input', { type: 'email', name: 'email' })
      ]),
      ...extra
    ]
  }
  // SHADE's widgets only, as the website plugin's lookup gives them.
  const result = validateTree(input, { components: name => name.startsWith('shade:') ? WIDGETS[name as WidgetName] : undefined })
  if (!result.ok) throw new Error(`The test tree is invalid: ${JSON.stringify(result.issues)}`)
  return result.tree
}

/** The site's styles: desktop-first (tablet 991, mobile 767), a colour variable `brand` and a size `gap`. */
export function siteStyles(base: 'desktop-first' | 'mobile-first' = 'desktop-first'): StyleSheet {
  const styles = emptyStyleSheet(base)
  styles.variables.push({
    id: 'site',
    modes: ['light', 'dark'],
    variables: [
      { name: 'brand', type: 'color', values: { light: hex('#1d4ed8'), dark: hex('#93c5fd') } },
      { name: 'accent', type: 'color', values: { light: hex('#be185d') } },
      { name: 'gap', type: 'size', values: { light: px(16) } }
    ]
  })
  const result = validateStyles(styles)
  if (!result.ok) throw new Error(`The test styles are invalid: ${JSON.stringify(result.issues)}`)
  return result.styles
}

export const ms = (value: number) => ({ kind: 'time' as const, value, unit: 'ms' as const })
export const num = (value: number) => ({ kind: 'number' as const, value })

/** A fade and slide in of the title on load. */
export function fadeIn(overrides: Partial<Interaction> = {}): Interaction {
  return {
    id: 'fadeIn',
    trigger: { on: 'load' },
    targets: ['title'],
    animation: {
      kind: 'keyframes',
      keyframes: [
        { opacity: num(0), translateY: px(24) },
        { opacity: num(1), translateY: px(0) }
      ],
      timing: { duration: ms(600), easing: 'ease-out-cubic' }
    },
    ...overrides
  }
}

export const sheet = (interactions: Interaction[], treeId = 'page-1'): SiteInteractions => ({ version: 1, trees: { [treeId]: interactions } })

/** The options `validateInteractions` gets for the sample site: the page tree as `page-1`, and the styles. */
export function siteOptions(extra: TreeNode[] = []) {
  const tree = pageTree(extra)
  const styles = siteStyles()
  return { trees: (id: string) => id === 'page-1' ? tree : undefined, styles }
}

/** The pause control (`shade:pause-motion`), as a page holds it. */
export const pauseControl = (id = 'pause'): TreeNode => ({ id, type: 'component', component: 'shade:pause-motion' })
