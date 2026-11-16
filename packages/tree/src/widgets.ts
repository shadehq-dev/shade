import type { ComponentInterface } from './components.ts'

/*
 * SHADE's accessible widgets' interfaces (decision 0017): components a tree names by a reserved id (`shade:dialog`),
 * so editors choose what something is and never write ARIA. Their markup and behaviour are `@shadestack/render`'s
 * (widgets.ts, dom/widgets.ts); their interfaces are here, so whoever checks trees (the website plugin's component
 * lookup, `validateTree`'s `components`) answers for them without the renderer.
 */

export type WidgetName = 'shade:disclosure' | 'shade:accordion' | 'shade:dialog' | 'shade:tabs' | 'shade:tab' | 'shade:menu' | 'shade:menu-item' | 'shade:skip-link' | 'shade:icon' | 'shade:navigation' | 'shade:year' | 'shade:mode-switch' | 'shade:pause-motion' | 'shade:code' | 'shade:embed'

/** The languages a code sample (`shade:code`) may be highlighted as; `plain` is not highlighted. */
export const CODE_LANGUAGES: readonly string[] = ['plain', 'html', 'css', 'javascript', 'typescript', 'json', 'bash']

/** The shapes an embed (`shade:embed`) may take: width to height. */
export const EMBED_RATIOS: readonly string[] = ['16:9', '4:3', '1:1']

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
  },
  // This year, in a copyright: the render's, which the visitor's browser makes its own.
  'shade:year': {
    props: {},
    slots: {},
    phrasing: true,
    interactive: false,
    tags: []
  },
  // A button that switches the site between its light and dark colours (the theme's `darkColors`), showing the mode
  // the page is in: an icon and `light` or `dark`, named "`label`: Light" (UI review 6b).
  'shade:mode-switch': {
    props: { label: { type: 'text' }, light: { type: 'text' }, dark: { type: 'text' } },
    slots: {},
    phrasing: true,
    interactive: true,
    tags: ['button']
  },
  // A button that pauses the page's animations and keeps the choice for the next page (WCAG 2.2.2); pressed while
  // paused. A page whose animations repeat forever by themselves needs one.
  'shade:pause-motion': {
    props: { label: { type: 'text' } },
    slots: {},
    phrasing: true,
    interactive: true,
    tags: ['button']
  },
  // A code sample (UI review 6c): its text, highlighted for its language when the page renders, on the server; a
  // `pre` that scrolls sideways and takes the keyboard's focus to do so.
  'shade:code': {
    props: { code: text, language: { type: 'choice', choices: CODE_LANGUAGES } },
    slots: {},
    phrasing: false,
    interactive: false,
    tags: ['pre']
  },
  // An outside player or map behind the visitor's consent (decision 0018 point 6): `category` is a plugin's consent
  // category (`<plugin>.<key>`) whose hosts include `url`'s; until the visitor allows it, a notice with the provider,
  // its privacy statement, "load this one" and "always allow" stands in its place, and the frame is only made then.
  'shade:embed': {
    props: { category: { type: 'text', required: true, translatable: false }, url: text, title: text, ratio: { type: 'choice', choices: EMBED_RATIOS } },
    slots: {},
    phrasing: false,
    interactive: true,
    tags: ['div', 'p', 'button']
  }
}

/** Whether `name` is one of SHADE's reserved component ids (`shade:…`). */
export const isWidgetName = (name: string): boolean => name.startsWith('shade:')
