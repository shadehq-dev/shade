import { LINK_SCHEMES } from '@shadestack/expressions'
import { LinkLiteral, placeInside, type ComponentNode, type Place, type TreeNode } from '@shadestack/tree'
import { highlightCode } from './code.ts'
import { iconSvg } from './icons.ts'
import { resolveProps } from './resolve-component.ts'
import type { LiveValue, TemplateNode } from './resolved.ts'
import type { Ctx, Resolver } from './resolver.ts'
import { codeMarkup, DIALOG_LEVELS, dialogMarkup, disclosureMarkup, EMBED_RATIOS, embedMarkup, embedOrigin, menuMarkup, modeSwitchMarkup, navigationMarkup, pauseMotionMarkup, skipLinkMarkup, tabsMarkup, WIDGETS, yearMarkup, type RenderWords, type WidgetName, type WidgetPart } from './widgets.ts'

/** A text property as nodes: a widget's label. */
function labelNodes(r: Resolver, value: unknown, live: LiveValue | undefined): TemplateNode[] {
  if (live) return [{ kind: 'live-text', value: live }]
  if (typeof value !== 'string' || !value) return []
  r.spendText(value)
  return [{ kind: 'text', text: value }]
}

/** The place inside a widget's own elements (`details` then `div`), for its slots' content. */
const insideTags = (place: Place, tags: readonly string[]): Place =>
  tags.reduce((at, tag) => placeInside(at, { id: 'widget', type: 'element', tag } as TreeNode, 'children'), place)

export function resolveWidget(r: Resolver, node: ComponentNode, ctx: Ctx): TemplateNode[] {
  const { input, runtime, report, marks, nextId, spendText, resolveNodes } = r
  const name = node.component as WidgetName
  const ui = Object.hasOwn(WIDGETS, name) ? WIDGETS[name] : undefined
  if (!ui) {
    report(ctx, node.id, { code: 'component', reason: `There is no widget ${node.component}` })
    return []
  }
  const { values, live } = resolveProps(r, node, ui, {}, ctx)
  // A slot's content stands inside the widget's own elements (a `div` in a `details`, in a `dialog`, a tab's panel).
  const container: Record<string, readonly string[]> = { 'shade:disclosure': ['details', 'div'], 'shade:accordion': ['div'], 'shade:dialog': ['dialog', 'div'], 'shade:tab': ['div'], 'shade:navigation': ['nav', 'div'] }
  const slotPlace = insideTags(ctx.place, Object.hasOwn(container, name) ? container[name]! : [])
  const slot = (slotName: string, inner: Partial<Ctx> = {}) => resolveNodes(node.slots && Object.hasOwn(node.slots, slotName) ? node.slots[slotName]! : [], { ...ctx, accordion: undefined, collect: undefined, place: slotPlace, ...inner })
  const nodeMarks = marks(ctx, node.id)
  const needsId = name === 'shade:dialog' || name === 'shade:tabs' || name === 'shade:menu' || name === 'shade:navigation'
  if (needsId && ctx.inLive) {
    report(ctx, node.id, { code: 'widget', reason: `${name} can't stand in a part that repeats or changes in the browser` })
    return []
  }
  if (Object.keys(live).length && name !== 'shade:disclosure' && name !== 'shade:dialog' && name !== 'shade:tab' && name !== 'shade:menu-item' && name !== 'shade:skip-link') {
    report(ctx, node.id, { code: 'widget', reason: `${name}'s properties are fixed when it renders` })
  }
  const label = (prop: string) => labelNodes(r, values[prop], live[prop])
  /**
   * The editor's text, else the word the widget says of its own: the site data's (`input.words`, in the page's
   * language). Null when neither is there: the rendering core chooses no words itself, so the widget is not rendered
   * (`noWords`, with an issue that says why).
   */
  const words = input.words
  const given = (value: unknown, word: (all: RenderWords) => string): string | null => (typeof value === 'string' && value ? value : words ? word(words) : null)
  const noWords = (): TemplateNode[] => {
    report(ctx, node.id, { code: 'widget', reason: `${name} needs the site data's words` })
    return []
  }
  switch (name) {
    case 'shade:disclosure':
      if (live.open) report(ctx, node.id, { code: 'widget', place: 'props.open', reason: 'Whether a disclosure starts open is fixed when it renders' })
      return [disclosureMarkup(nodeMarks, label('summary'), slot('content'), values.open === true, ctx.accordion)]
    case 'shade:accordion':
      return [{ kind: 'element', tag: 'div', attributes: { class: 'shade-accordion', ...nodeMarks }, children: slot('items', values.exclusive === true ? { accordion: nextId() } : {}) }]
    case 'shade:dialog': {
      const close = live.closeLabel ? null : given(values.closeLabel, all => all.close)
      if (!live.closeLabel && close === null) return noWords()
      const closeLabel = live.closeLabel ? label('closeLabel') : labelNodes(r, close, undefined)
      // The heading's level names a tag: only one of the levels the widget declares, whatever a binding gave.
      const level = typeof values.level === 'string' && DIALOG_LEVELS.includes(values.level) ? values.level : '2'
      return [dialogMarkup(nextId(), nodeMarks, label('label'), label('title'), closeLabel, level, slot('content'))]
    }
    case 'shade:tabs':
    case 'shade:menu': {
      const parts: WidgetPart[] = []
      const rest = slot(name === 'shade:tabs' ? 'tabs' : 'items', { collect: parts })
      if (rest.length) report(ctx, node.id, { code: 'widget', reason: `${name} holds only its ${name === 'shade:tabs' ? 'tabs' : 'items'}` })
      const want = name === 'shade:tabs' ? 'shade:tab' : 'shade:menu-item'
      const own = parts.filter(part => part.widget === want)
      if (!own.length) return []
      return name === 'shade:tabs'
        ? [tabsMarkup(nextId(), nodeMarks, typeof values.label === 'string' && values.label ? (spendText(values.label), values.label) : undefined, own)]
        : [menuMarkup(nextId(), nodeMarks, label('label'), own)]
    }
    case 'shade:navigation': {
      // Its name and its button's words are fixed when it renders: a landmark's name, read before the page is.
      if (Object.keys(live).length) report(ctx, node.id, { code: 'widget', reason: 'A navigation\'s properties are fixed when it renders' })
      const navLabel = given(values.label, all => all.navigation)
      const toggle = given(values.toggleLabel, all => all.menu)
      if (navLabel === null || toggle === null) return noWords()
      spendText(navLabel)
      spendText(toggle)
      return [navigationMarkup(nextId(), nodeMarks, navLabel, [{ kind: 'text', text: toggle }], slot('items'))]
    }
    case 'shade:icon': {
      // The icon set's SVG, written on the server, in a client island's template too: its name is fixed when it renders.
      if (Object.keys(live).length) report(ctx, node.id, { code: 'widget', reason: 'An icon\'s properties are fixed when it renders' })
      const iconName = typeof values.name === 'string' ? values.name : ''
      const svg = iconSvg(iconName, typeof values.label === 'string' && values.label ? values.label : undefined)
      if (!svg) {
        report(ctx, node.id, { code: 'widget', place: 'props.name', reason: `There is no icon "${iconName.slice(0, 64)}"` })
        return []
      }
      spendText(svg)
      return [{ kind: 'icon', name: iconName, svg, attributes: nodeMarks }]
    }
    case 'shade:year': {
      // Written on the server in the site's time zone; the visitor's browser sets its own (`shade-year`). Never in a
      // client island, whose view is rendered in the browser.
      if (ctx.island?.render === 'client') {
        report(ctx, node.id, { code: 'widget', reason: 'A year can\'t stand in an interactive part' })
        return []
      }
      const year = new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: input.timeZone ?? 'UTC' }).format(input.now ?? new Date())
      spendText(year)
      return [yearMarkup(nodeMarks, year)]
    }
    case 'shade:mode-switch': {
      // Its words are fixed when it renders; never in a client island, whose view the browser renders.
      if (ctx.island?.render === 'client') {
        report(ctx, node.id, { code: 'widget', reason: 'A mode switch can\'t stand in an interactive part' })
        return []
      }
      const label = given(values.label, all => all.colourMode)
      const light = given(values.light, all => all.light)
      const dark = given(values.dark, all => all.dark)
      if (label === null || light === null || dark === null) return noWords()
      // Each mode's icon, the icon set's own SVG, decorative: the word names the mode.
      const icon = (name: string): TemplateNode[] => [{ kind: 'icon', name, svg: iconSvg(name)!, attributes: {} }, { kind: 'text', text: ' ' }]
      for (const text of [label, light, dark]) spendText(text)
      return [modeSwitchMarkup(nodeMarks, label, [...icon('sun'), { kind: 'text', text: light }], [...icon('moon'), { kind: 'text', text: dark }])]
    }
    case 'shade:code': {
      // Highlighted on the server: never in a client island, whose view the browser renders (no tokenizer goes there).
      if (ctx.island?.render === 'client') {
        report(ctx, node.id, { code: 'widget', reason: 'A code sample can\'t stand in an interactive part' })
        return []
      }
      if (Object.keys(live).length) report(ctx, node.id, { code: 'widget', reason: 'A code sample\'s properties are fixed when it renders' })
      const code = typeof values.code === 'string' ? values.code : ''
      const language = typeof values.language === 'string' ? values.language : 'plain'
      spendText(code)
      return [codeMarkup(nodeMarks, language, highlightCode(code, language))]
    }
    case 'shade:embed': {
      // An outside frame behind the visitor's consent (decision 0018 point 6): its category's, from one of its hosts,
      // fixed when it renders; never in a client island, whose view the browser renders.
      if (ctx.island?.render === 'client') {
        report(ctx, node.id, { code: 'widget', reason: 'An embed can\'t stand in an interactive part' })
        return []
      }
      if (Object.keys(live).length) report(ctx, node.id, { code: 'widget', reason: 'An embed\'s properties are fixed when it renders' })
      const key = typeof values.category === 'string' ? values.category : ''
      const category = (input.consent ?? []).find(candidate => candidate.key === key)
      if (!category) {
        report(ctx, node.id, { code: 'widget', place: 'props.category', reason: `There is no consent category "${key.slice(0, 64)}" of a plugin that is on` })
        return []
      }
      const url = typeof values.url === 'string' ? values.url.trim() : ''
      const origin = embedOrigin(url, category.hosts)
      if (!origin) {
        report(ctx, node.id, { code: 'widget', place: 'props.url', reason: `An embed of ${key} loads from one of its hosts: ${category.hosts.join(', ')}` })
        return []
      }
      const title = typeof values.title === 'string' ? values.title : ''
      if (!title) {
        report(ctx, node.id, { code: 'widget', place: 'props.title', reason: 'An embed needs a title: its frame is named by it' })
        return []
      }
      const ratio = typeof values.ratio === 'string' && EMBED_RATIOS.includes(values.ratio) ? values.ratio : '16:9'
      const privacyUrl = category.privacyUrl ?? null
      if (!words) return noWords()
      for (const value of [url, title, category.label]) spendText(value)
      return [embedMarkup(nodeMarks, { category: key, url, host: new URL(origin).host, title, ratio, label: category.label, privacyUrl }, words.embed)]
    }
    case 'shade:pause-motion': {
      // As the mode switch: its words fixed when it renders, never in a client island.
      if (ctx.island?.render === 'client') {
        report(ctx, node.id, { code: 'widget', reason: 'A pause control can\'t stand in an interactive part' })
        return []
      }
      const pause = given(values.label, all => all.pauseMotion)
      if (pause === null) return noWords()
      spendText(pause)
      return [pauseMotionMarkup(nodeMarks, [{ kind: 'text', text: pause }])]
    }
    case 'shade:skip-link': {
      // To the page's main content: an id the editor gave it (`main` by default), never a URL.
      const target = typeof values.target === 'string' && values.target ? values.target : 'main'
      if (!/^[A-Za-z][\w-]{0,63}$/.test(target)) {
        report(ctx, node.id, { code: 'widget', place: 'props.target', reason: 'A skip link goes to an id on the page' })
        return []
      }
      const skip = live.label ? null : given(values.label, all => all.skipLink)
      if (!live.label && skip === null) return noWords()
      const text = live.label ? label('label') : labelNodes(r, skip, undefined)
      return [skipLinkMarkup(nodeMarks, target, text)]
    }
    case 'shade:tab':
    case 'shade:menu-item': {
      if (!ctx.collect) {
        report(ctx, node.id, { code: 'widget', reason: `${name} stands only in ${name === 'shade:tab' ? 'shade:tabs' : 'shade:menu'}` })
        return []
      }
      if (ctx.inLive) {
        report(ctx, node.id, { code: 'widget', reason: `${name} can't stand in a part that repeats or changes in the browser` })
        return []
      }
      const part: WidgetPart = { widget: name, nodeId: node.id, marks: nodeMarks, label: label('label'), content: name === 'shade:tab' ? slot('content') : [] }
      if (name === 'shade:menu-item') {
        const link = LinkLiteral.safeParse(values.link)
        let href: string | null = null
        if (link.success) {
          try {
            const address = link.data.kind === 'url' ? link.data.url : input.links?.(link.data)
            href = address === undefined ? null : runtime.url(address, LINK_SCHEMES)
          } catch {
            href = null
          }
        }
        if (!href) {
          report(ctx, node.id, { code: 'widget', place: 'props.link', reason: 'A menu item needs a link that is allowed' })
          return []
        }
        part.href = href
        part.newTab = link.success && link.data.newTab === true
      }
      ctx.collect.push(part)
      return []
    }
  }
}
