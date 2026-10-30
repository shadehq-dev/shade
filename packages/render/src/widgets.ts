import type { ComponentInterface } from '@shadestack/tree'
import type { AttributeValues, TemplateNode } from './resolved'

/*
 * SHADE's accessible widgets (decision 0017, editor plan "What the web packages own"): components a tree names by a
 * reserved id (`shade:dialog`), so editors choose what something is (a dialog, tabs, a menu) and never write ARIA.
 * The rendering core writes their markup with the roles, states and relations ARIA's patterns ask for; behaviour that
 * needs script (opening a dialog, moving between tabs, a menu's keys) is one framework-free set of custom elements
 * (`@shadestack/render/dom`'s `defineWidgets`), the same for all four frameworks:
 *
 * | Widget             | Markup                                                       | Script                              |
 * | ------------------ | ------------------------------------------------------------ | ----------------------------------- |
 * | `shade:disclosure` | `<details>` and `<summary>`                                  | none: the browser's own             |
 * | `shade:accordion`  | disclosures sharing a `name` (one open at a time)            | none: the browser's own             |
 * | `shade:dialog`     | a button that opens a modal `<dialog>`, labelled by its title | `shade-dialog`: open, close, focus  |
 * | `shade:tabs`       | `tablist`, `tab` and `tabpanel`, linked by ids               | `shade-tabs`: arrows, Home, End     |
 * | `shade:menu`       | a menu button and a `menu` of links                          | `shade-menu`: arrows, Escape, Tab   |
 * | `shade:skip-link`  | a link to the main content, shown when it has focus          | none: the browser's own             |
 * | `shade:icon`       | a Lucide icon as inline SVG, named for screen readers or not | none                                |
 * | `shade:navigation` | a labelled `nav`, and on narrow screens a button opening it  | `shade-navigation`: open, Escape    |
 *
 * Their ids are reserved: `shade:` can't be a library component's or a plugin's name, and the library can't define
 * one. The website plugin's component lookup (C5) answers for them with `WIDGETS`.
 */

export type WidgetName = 'shade:disclosure' | 'shade:accordion' | 'shade:dialog' | 'shade:tabs' | 'shade:tab' | 'shade:menu' | 'shade:menu-item' | 'shade:skip-link' | 'shade:icon' | 'shade:navigation'

/** The heading levels a dialog's title may have: the only tags its `level` property can name. */
export const DIALOG_LEVELS: readonly string[] = ['2', '3', '4']

const text = { type: 'text', required: true } as const

/** The widgets' interfaces, for the tree's checks (`ComponentLookup`) and the editor's property panel. */
export const WIDGETS: Readonly<Record<WidgetName, ComponentInterface>> = {
  'shade:disclosure': {
    props: { summary: text, open: { type: 'toggle' } },
    slots: { content: {} },
    root: 'details',
    phrasing: false,
    interactive: true,
    tags: ['details', 'div', 'summary']
  },
  'shade:accordion': {
    props: { exclusive: { type: 'toggle' } },
    slots: { items: { allow: ['shade:disclosure'] } },
    root: 'div',
    phrasing: false,
    interactive: true,
    tags: ['details', 'div', 'summary']
  },
  'shade:dialog': {
    props: { label: text, title: text, closeLabel: { type: 'text' }, level: { type: 'choice', choices: DIALOG_LEVELS } },
    slots: { content: {} },
    phrasing: false,
    interactive: true,
    tags: ['button', 'div', 'h2', 'h3', 'h4']
  },
  'shade:tabs': {
    props: { label: { type: 'text' } },
    slots: { tabs: { allow: ['shade:tab'] } },
    phrasing: false,
    interactive: true,
    tags: ['button', 'div']
  },
  'shade:tab': {
    props: { label: text },
    slots: { content: {} },
    phrasing: false,
    interactive: true,
    tags: ['button', 'div']
  },
  'shade:menu': {
    props: { label: text },
    slots: { items: { allow: ['shade:menu-item'] } },
    phrasing: false,
    interactive: true,
    tags: ['a', 'button', 'li', 'ul']
  },
  'shade:menu-item': {
    props: { label: text, link: { type: 'link', required: true } },
    slots: {},
    root: 'li',
    phrasing: false,
    interactive: true,
    tags: ['a', 'li']
  },
  'shade:skip-link': {
    props: { label: { type: 'text' }, target: { type: 'text', translatable: false } },
    slots: {},
    root: 'a',
    phrasing: true,
    interactive: true,
    tags: ['a']
  },
  // A site's menu: what it holds (links, dropdowns, a loop over the navigation) in a labelled nav; on narrow screens a
  // button opens and closes it, and without script it simply shows.
  'shade:navigation': {
    props: { label: { type: 'text' }, toggleLabel: { type: 'text' } },
    slots: { items: {} },
    phrasing: false,
    interactive: true,
    tags: ['button', 'div', 'nav']
  },
  // The icon's name is Lucide's (`mail`); its label, when it has one, is what a screen reader says.
  'shade:icon': {
    props: { name: { type: 'text', required: true, translatable: false }, label: { type: 'text' } },
    slots: {},
    phrasing: true,
    interactive: false,
    tags: []
  }
}

/** Whether `name` is one of SHADE's reserved component ids (`shade:…`). */
export const isWidgetName = (name: string): boolean => name.startsWith('shade:')

/** A widget's own markup element. */
export const widgetElement = (tag: string, attributes: AttributeValues, children: TemplateNode[]): TemplateNode => ({ kind: 'element', tag, attributes, children })

/** A tab or a menu item, as its widget gathers them from its slot. */
export interface WidgetPart {
  widget: 'shade:tab' | 'shade:menu-item'
  nodeId: string
  /** The edit-mode markers of the part's instance. */
  marks: AttributeValues
  label: TemplateNode[]
  content: TemplateNode[]
  /** For a menu item: its checked link and whether it opens a new tab. */
  href?: string
  newTab?: boolean
}

/**
 * A site's navigation: a labelled `nav` around its content, and a button (hidden until the script upgrades it, so
 * without script the menu shows) that opens and closes it on narrow screens (`render.css`).
 */
export function navigationMarkup(id: string, marks: AttributeValues, label: string, toggle: TemplateNode[], content: TemplateNode[]): TemplateNode {
  return widgetElement('shade-navigation', { class: 'shade-navigation', ...marks }, [
    widgetElement('button', { 'type': 'button', 'class': 'shade-navigation__toggle', 'aria-expanded': 'false', 'aria-controls': id, 'hidden': true }, toggle),
    widgetElement('nav', { 'id': id, 'class': 'shade-navigation__nav', 'aria-label': label }, [widgetElement('div', { class: 'shade-navigation__content' }, content)])
  ])
}

/**
 * A skip link: the first thing a keyboard reaches on the page, to its main content (WCAG's bypass blocks), hidden
 * until it has focus (`render.css`). It belongs at the top of the layout's header part, its target the main
 * element's id.
 */
export function skipLinkMarkup(marks: AttributeValues, target: string, label: TemplateNode[]): TemplateNode {
  return widgetElement('a', { class: 'shade-skip-link', href: `#${target}`, ...marks }, label)
}

/** A disclosure: `<details>` with its summary; `name` when it is one of an exclusive accordion's. */
export function disclosureMarkup(marks: AttributeValues, summary: TemplateNode[], content: TemplateNode[], open: boolean, name: string | undefined): TemplateNode {
  return widgetElement('details', { class: 'shade-disclosure', ...(name ? { name } : {}), ...(open ? { open: true } : {}), ...marks }, [
    widgetElement('summary', { class: 'shade-disclosure__summary' }, summary),
    widgetElement('div', { class: 'shade-disclosure__content' }, content)
  ])
}

/**
 * A dialog (ARIA's modal dialog pattern on the native `<dialog>`): a button that opens it (`shade-dialog` calls
 * `showModal`, which keeps focus inside and closes on Escape), the dialog labelled by its title, and a close button;
 * focus goes back to the button when it closes.
 */
export function dialogMarkup(id: string, marks: AttributeValues, label: TemplateNode[], title: TemplateNode[], closeLabel: TemplateNode[], level: string, content: TemplateNode[]): TemplateNode {
  return widgetElement('shade-dialog', { class: 'shade-dialog', ...marks }, [
    widgetElement('button', { 'type': 'button', 'class': 'shade-dialog__open', 'aria-haspopup': 'dialog', 'aria-controls': id }, label),
    widgetElement('dialog', { 'id': id, 'class': 'shade-dialog__dialog', 'aria-labelledby': `${id}-title` }, [
      widgetElement('div', { class: 'shade-dialog__header' }, [
        widgetElement(`h${level}`, { id: `${id}-title`, class: 'shade-dialog__title' }, title),
        widgetElement('button', { type: 'button', class: 'shade-dialog__close' }, closeLabel)
      ]),
      widgetElement('div', { class: 'shade-dialog__body' }, content)
    ])
  ])
}

/**
 * Tabs (ARIA's tabs pattern, automatic activation): a `tablist` of `tab` buttons, each controlling its `tabpanel`;
 * the first selected, the others' panels hidden and their tabs out of the tab order (`shade-tabs` moves between them
 * with the arrow keys, Home and End).
 */
export function tabsMarkup(id: string, marks: AttributeValues, label: string | undefined, tabs: readonly WidgetPart[]): TemplateNode {
  return widgetElement('shade-tabs', { class: 'shade-tabs', ...marks }, [
    widgetElement('div', { role: 'tablist', class: 'shade-tabs__list', ...(label ? { 'aria-label': label } : {}) }, tabs.map((tab, index) =>
      widgetElement('button', {
        'type': 'button',
        'role': 'tab',
        'id': `${id}-tab-${index + 1}`,
        'class': 'shade-tabs__tab',
        'aria-controls': `${id}-panel-${index + 1}`,
        'aria-selected': index === 0 ? 'true' : 'false',
        'tabindex': index === 0 ? '0' : '-1',
        ...tab.marks
      }, tab.label))),
    ...tabs.map((tab, index) => widgetElement('div', {
      'role': 'tabpanel',
      'id': `${id}-panel-${index + 1}`,
      'class': 'shade-tabs__panel',
      'aria-labelledby': `${id}-tab-${index + 1}`,
      'tabindex': '0',
      ...(index === 0 ? {} : { hidden: true })
    }, tab.content))
  ])
}

/**
 * A menu button (ARIA's menu button pattern): a button that opens a `menu` of links (`menuitem`), closed at first;
 * `shade-menu` opens it with Enter, Space or the arrow keys, moves with the arrows, Home and End, and closes it with
 * Escape (focus back on the button) or Tab.
 */
export function menuMarkup(id: string, marks: AttributeValues, label: TemplateNode[], items: readonly WidgetPart[]): TemplateNode {
  return widgetElement('shade-menu', { class: 'shade-menu', ...marks }, [
    widgetElement('button', { 'type': 'button', 'id': `${id}-button`, 'class': 'shade-menu__button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': `${id}-menu` }, label),
    widgetElement('ul', { 'role': 'menu', 'id': `${id}-menu`, 'class': 'shade-menu__list', 'aria-labelledby': `${id}-button`, 'hidden': true }, items.map(item =>
      widgetElement('li', { role: 'none', ...item.marks }, [
        widgetElement('a', { role: 'menuitem', class: 'shade-menu__item', href: item.href!, tabindex: '-1', ...(item.newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {}) }, item.label)
      ])))
  ])
}
