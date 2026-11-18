import type { AttributeValues, TemplateNode } from './resolved.ts'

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
 * | `shade:tabs`       | `tablist`, `tab` and `tabpanel`, linked by ids; without script every panel shows | `shade-tabs`: arrows, Home, End |
 * | `shade:menu`       | a menu button and a `menu` of links; without script a plain list | `shade-menu`: arrows, Escape, Tab |
 * | `shade:skip-link`  | a link to the main content, shown when it has focus          | none: the browser's own             |
 * | `shade:icon`       | a Lucide icon as inline SVG, named for screen readers or not | none                                |
 * | `shade:navigation` | a labelled `nav`, and on narrow screens a button opening it  | `shade-navigation`: open, Escape    |
 * | `shade:year`       | this year as text (the render's, in the site's time zone)    | `shade-year`: the visitor's year    |
 * | `shade:mode-switch` | a button showing the page's mode, an icon and Light or Dark (hidden without script) | `shade-mode-switch`: light or dark, remembered |
 * | `shade:pause-motion` | a button, pressed while animations are paused (hidden without script) | `shade-pause-motion`: paused or not, remembered |
 * | `shade:embed`      | a notice in an outside frame's place, with its provider, privacy statement and two buttons | `@shadestack/client/consent`'s runtime: makes the frame once allowed |
 *
 * Their ids are reserved: `shade:` can't be a library component's or a plugin's name, and the library can't define
 * one. The website plugin's component lookup (C5) answers for them with `WIDGETS`.
 */

export { DIALOG_LEVELS, EMBED_RATIOS, isWidgetName, WIDGETS, type WidgetName } from '@shadestack/tree'
export { MODE_ATTRIBUTE, MODE_SCRIPT, MODE_STORAGE_KEY, startingMode } from './mode.ts'
export { MOTION_EVENT, MOTION_STORAGE_KEY } from './motion.ts'

/**
 * The words SHADE's widgets say when the editor gave none, and an embed's notice: the site data's `words`, in the page's
 * language (core's language files, batch ES2b). The rendering core chooses no words itself: it shows what it's given.
 * `{host}` and `{label}` are filled in here.
 */
export interface RenderWords {
  skipLink: string
  close: string
  navigation: string
  menu: string
  colourMode: string
  light: string
  dark: string
  pauseMotion: string
  embed: { notice: string, privacy: string, load: string, always: string }
}

/** `{name}` in a word filled in with its value; other braces stay as written. */
export const fillWord = (text: string, values: Readonly<Record<string, string>>): string =>
  text.replace(/\{([A-Za-z][A-Za-z0-9]*)\}/g, (whole, name: string) => (Object.hasOwn(values, name) ? values[name]! : whole))

/**
 * The origin an embed's address loads from, when it is one of the category's hosts (`https://host`, or `https://*.domain`
 * for its subdomains): `https:` only, no user name or password. Null otherwise: the embed then renders nothing.
 */
export function embedOrigin(url: string, hosts: readonly string[]): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null
  const allowed = hosts.some((host) => {
    if (!host.startsWith('https://*.')) return host === parsed.origin
    const domain = host.slice('https://*.'.length)
    return !parsed.port && parsed.hostname.endsWith(`.${domain}`)
  })
  return allowed ? parsed.origin : null
}

/** The class an embed's shape gives it: `16:9` is `shade-embed--16x9`. */
export const embedRatioClass = (ratio: string) => `shade-embed--${ratio.replace(':', 'x')}`

/**
 * An outside frame's place until the visitor allows its consent category (decision 0018 point 6): its title, where it
 * loads from, the provider's privacy statement, and buttons to load this one or always allow the category. The frame's
 * address and title are carried in data attributes; `@shadestack/client/consent`'s runtime makes the frame (and checks
 * the address again). The same markup as `consentEmbedHtml`, held to it by the conformance suite.
 */
export function embedMarkup(marks: AttributeValues, embed: { category: string, url: string, host: string, title: string, ratio: string, label: string, privacyUrl: string | null }, words: RenderWords['embed']): TemplateNode {
  const text = (value: string): TemplateNode => ({ kind: 'text', text: value })
  return widgetElement('div', { 'class': `shade-embed ${embedRatioClass(embed.ratio)}`, 'data-shade-embed': embed.category, 'data-shade-embed-src': embed.url, 'data-shade-embed-title': embed.title, ...marks }, [
    widgetElement('div', { class: 'shade-embed__facade' }, [
      widgetElement('p', { class: 'shade-embed__title' }, [text(embed.title)]),
      widgetElement('p', { class: 'shade-embed__notice' }, [text(fillWord(words.notice, { host: embed.host }))]),
      ...embed.privacyUrl ? [widgetElement('p', { class: 'shade-embed__privacy' }, [widgetElement('a', { href: embed.privacyUrl, rel: 'noopener noreferrer', target: '_blank' }, [text(words.privacy)])])] : [],
      widgetElement('div', { class: 'shade-embed__actions' }, [
        widgetElement('button', { 'type': 'button', 'class': 'shade-embed__button', 'data-shade-embed-load': '' }, [text(words.load)]),
        widgetElement('button', { 'type': 'button', 'class': 'shade-embed__button', 'data-shade-embed-always': '' }, [text(fillWord(words.always, { label: embed.label }))])
      ])
    ])
  ])
}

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
 * This year (a copyright's): the render's, as text, which `shade-year` sets to the visitor's own, so a page built last
 * year shows this one. Without script the render's year shows.
 */
export function yearMarkup(marks: AttributeValues, year: string): TemplateNode {
  return widgetElement('shade-year', { ...marks }, [{ kind: 'text', text: year }])
}

/**
 * The mode switch (UI review 6b): a button showing the mode the page is in, an icon and its word (`light`, `dark`),
 * one of the two shown, named "`label`: Light"; hidden until `shade-mode-switch` upgrades it (without script it could
 * do nothing), which shows the page's mode and switches to the other on a press. No `aria-pressed`: it says what is.
 */
export function modeSwitchMarkup(marks: AttributeValues, label: string, light: TemplateNode[], dark: TemplateNode[]): TemplateNode {
  return widgetElement('shade-mode-switch', { ...marks }, [
    widgetElement('button', { 'type': 'button', 'class': 'shade-mode-switch', 'data-label': label, 'hidden': true }, [
      widgetElement('span', { class: 'shade-mode-switch__light' }, light),
      widgetElement('span', { class: 'shade-mode-switch__dark', hidden: true }, dark)
    ])
  ])
}

/**
 * A code sample (`shade:code`): a `pre` holding a `code`, its tokens in `span`s with a class per kind
 * (`shade-token shade-token--keyword`), coloured by `render.css` from the theme. It scrolls sideways, so it is a named
 * region the keyboard can reach and scroll (WCAG 2.1.1).
 */
export function codeMarkup(marks: AttributeValues, language: string, tokens: TemplateNode[]): TemplateNode {
  return widgetElement('pre', { ...marks, 'class': 'shade-code-block', 'data-language': language, 'tabindex': '0' }, [
    widgetElement('code', {}, tokens)
  ])
}

/**
 * The pause control: a button saying `label`, hidden until `shade-pause-motion` upgrades it (without script nothing
 * moves by itself), then pressed while the page's animations are paused (WCAG 2.2.2).
 */
export function pauseMotionMarkup(marks: AttributeValues, label: TemplateNode[]): TemplateNode {
  return widgetElement('shade-pause-motion', { ...marks }, [
    widgetElement('button', { 'type': 'button', 'class': 'shade-pause-motion', 'aria-pressed': 'false', 'hidden': true }, label)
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
 * the first selected, the others' tabs out of the tab order (`shade-tabs` moves between them with the arrow keys, Home
 * and End). Every panel shows and the list is hidden until `shade-tabs` upgrades them (its buttons need the script),
 * which shows the list and hides the other panels: without script every panel can be reached.
 */
export function tabsMarkup(id: string, marks: AttributeValues, label: string | undefined, tabs: readonly WidgetPart[]): TemplateNode {
  return widgetElement('shade-tabs', { class: 'shade-tabs', ...marks }, [
    widgetElement('div', { role: 'tablist', class: 'shade-tabs__list', ...(label ? { 'aria-label': label } : {}), hidden: true }, tabs.map((tab, index) =>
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
      'tabindex': '0'
    }, tab.content))
  ])
}

/**
 * A menu button (ARIA's menu button pattern): a button that opens a `menu` of links (`menuitem`), closed at first;
 * `shade-menu` opens it with Enter, Space or the arrow keys, moves with the arrows, Home and End, and closes it with
 * Escape (focus back on the button) or Tab. Until `shade-menu` upgrades it the links are a plain list that shows and
 * the button is hidden (it needs the script); the script gives the list and links their roles, closes it and shows
 * the button.
 */
export function menuMarkup(id: string, marks: AttributeValues, label: TemplateNode[], items: readonly WidgetPart[]): TemplateNode {
  return widgetElement('shade-menu', { class: 'shade-menu', ...marks }, [
    widgetElement('button', { 'type': 'button', 'id': `${id}-button`, 'class': 'shade-menu__button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': `${id}-menu`, 'hidden': true }, label),
    widgetElement('ul', { 'id': `${id}-menu`, 'class': 'shade-menu__list', 'aria-labelledby': `${id}-button` }, items.map(item =>
      widgetElement('li', { ...item.marks }, [
        widgetElement('a', { class: 'shade-menu__item', href: item.href!, ...(item.newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {}) }, item.label)
      ])))
  ])
}
