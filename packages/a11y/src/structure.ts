import { placeInside, placementProblem, TOP, type AttributeLiteral, type ElementNode, type Place, type TreeNode, type Value } from '@shadestack/tree'
import { directElements, earlierTogether, firstNodes, presence, repeated, together } from './branches.ts'
import { show, type RuleContext } from './context.ts'
import { quote } from './report.ts'
import type { RenderedElement, RenderedNode } from './render.ts'
import { attributeText, elementName, idList, inLanguage, MAYBE, NO, perLanguage, referenced, YES } from './text.ts'
import type { RuleId } from './rules.ts'

/*
 * The page's structure: what the tree's nesting rules (decision 0014) leave to the checker.
 * - **Nesting on the rendered page:** the tree's own rules (`placementProblem`, `placeInside`), applied again to the
 *   page with its components expanded and its slots filled. A page is validated against the component interfaces of
 *   the day it was saved; when a component changes later (a card that now holds a link, a button component whose
 *   slot the page filled with a link), only the rendered page shows the link in a link or the heading in a heading;
 * - **What comes first:** a details element's summary, a fieldset's legend and a table's caption must be its first
 *   child, through every branch (an If before the summary that may render something breaks it);
 * - **ids** unique on the rendered page: across the page, its layout, its components (a component with an id used
 *   twice repeats it) and the items of a list (an id inside an Each repeats with every item). Two uses in different
 *   branches of one If never meet, so they're allowed;
 * - **references** (`aria-labelledby`, `aria-describedby`, a label's `for`, a cell's `headers`, an input's `list`)
 *   name ids that are on the page;
 * - **landmarks:** one `main` (counting the layout's, when it wraps the page), and a label on each navigation when
 *   there is more than one.
 */

const FIRST_CHILD: readonly { parent: string, child: string, rule: RuleId, missing?: RuleId, missingMessage?: string }[] = [
  { parent: 'details', child: 'summary', rule: 'summary-first', missing: 'details-summary', missingMessage: 'This <details> has no <summary>: browsers show "Details" in the visitor\'s language. Add a summary that says what it opens' },
  { parent: 'fieldset', child: 'legend', rule: 'legend-first', missing: 'fieldset-legend', missingMessage: 'This <fieldset> has no <legend>: add one that names the group of fields' },
  { parent: 'table', child: 'caption', rule: 'caption-first' }
]

/** A value the nesting rules read only as there: an attribute the checker can't know. */
const UNKNOWN_VALUE: Value<AttributeLiteral> = { kind: 'binding', expression: { type: 'path', root: 'entry', keys: ['value'] } }

/** A rendered element as the tree's nesting rules read it: its tag and the attributes it has (no children, no events). */
function asTreeNode(element: RenderedElement): ElementNode {
  const attributes: Record<string, Value<AttributeLiteral>> = {}
  for (const [name, value] of element.attributes) attributes[name] = value.known ? { kind: 'literal', value: value.value as AttributeLiteral } : UNKNOWN_VALUE
  return { id: element.ref.nodeId || 'main', type: 'element', tag: element.tag, attributes }
}

const EMBED: TreeNode = { id: 'embed', type: 'embed', html: '' }

function checkNesting(context: RuleContext): void {
  const { page, reporter } = context
  const stack: { node: RenderedNode, place: Place }[] = page.nodes.toReversed().map(node => ({ node, place: TOP }))
  while (stack.length) {
    const { node, place } = stack.pop()!
    let inner: readonly RenderedNode[] = []
    let next = place
    switch (node.kind) {
      case 'element': {
        inner = node.children
        // An island's or a widget's wrapper stands where the island or the widget does, which the tree checked; what is
        // in it stands in the same place.
        if (node.synthetic === 'island' || node.synthetic === 'widget') break
        const tree = asTreeNode(node)
        const problem = placementProblem(place, tree)
        if (problem && (problem.code === 'nesting' || problem.code === 'interactive')) {
          reporter.add('nesting', node, `${problem.message}. This shows on the page with its components and slot content in place: change the component or what the page puts in it`)
        }
        next = placeInside(place, tree, 'children')
        break
      }
      case 'opaque': {
        if (node.what !== 'embed') break
        const problem = placementProblem(place, EMBED)
        if (problem) reporter.add('nesting', node, `${problem.message}. This shows on the page with its components and slot content in place`)
        break
      }
      case 'if':
        inner = [...node.then, ...node.else]
        break
      case 'each':
        inner = [...node.items, ...node.empty]
        break
      case 'text':
        break
    }
    for (let index = inner.length - 1; index >= 0; index--) stack.push({ node: inner[index]!, place: next })
  }
}

function checkFirstChildren(context: RuleContext): void {
  const { page, reporter } = context
  for (const element of page.elements) {
    if (element.synthetic) continue
    const spec = FIRST_CHILD.find(item => item.parent === element.tag)
    if (!spec) continue
    const own = directElements(element.children).filter(child => child.tag === spec.child && !child.synthetic)
    if (!own.length) {
      if (spec.missing) reporter.add(spec.missing, element, spec.missingMessage!)
      continue
    }
    const first = firstNodes(element.children)
    const wrong = first.nodes.some(node => node.kind !== 'element' || node.tag !== spec.child || node.synthetic)
    if (wrong) {
      reporter.add(spec.rule, own[0]!, `This ${show(spec.child)} must be the first thing in its ${show(spec.parent)}, in every branch: move it to the top, before any text, element, condition or list that may show first`)
    }
    own.forEach((child, index) => {
      if (repeated(child.choices) && !repeated(element.choices)) {
        reporter.add(spec.rule, child, `This ${show(spec.child)} repeats with a list's items: a ${show(spec.parent)} has one`)
        return
      }
      const before = earlierTogether(own, index)
      if (before) reporter.add(spec.rule, child, `A ${show(spec.parent)} has one ${show(spec.child)}, and this is a second one: only the first counts`, { related: [before.ref] })
    })
  }
}

function checkIds(context: RuleContext, reservedIds: ReadonlySet<string>): void {
  const { page, reporter } = context
  for (const [id, elements] of page.ids) {
    elements.forEach((element, index) => {
      if (reservedIds.has(id)) {
        reporter.add('duplicate-id', element, `The id ${quote(id)} is already the layout's (the site's own, such as its skip link's target): a link to it would lead there. Pick another id`)
        return
      }
      if (repeated(element.choices)) {
        reporter.add('duplicate-id', element, `The id ${quote(id)} repeats with every item of its list: ids must be unique on the page. Leave it out, or move the element out of the list`)
        return
      }
      const first = earlierTogether(elements, index)
      if (!first) return
      const where = first.ref.instances.length || element.ref.instances.length ? ' (a component used more than once repeats its ids)' : ''
      reporter.add('duplicate-id', element, `The id ${quote(id)} is used more than once on the page${where}: ids must be unique`, { related: [first.ref] })
    })
  }
}

const REFERENCES: readonly { attribute: string, tags?: readonly string[], what: string }[] = [
  { attribute: 'aria-labelledby', what: 'label' },
  { attribute: 'aria-describedby', what: 'description' },
  { attribute: 'for', tags: ['label', 'output'], what: 'field' },
  { attribute: 'headers', tags: ['th', 'td'], what: 'header cell' },
  { attribute: 'list', tags: ['input'], what: 'list of suggestions' }
]

function checkReferences(context: RuleContext): void {
  const { page, reporter } = context
  for (const element of page.elements) {
    if (element.synthetic) continue
    for (const reference of REFERENCES) {
      if (reference.tags && !reference.tags.includes(element.tag)) continue
      for (const id of idList(element, reference.attribute)) {
        if (!page.ids.has(id)) reporter.add('id-reference', element, `${reference.attribute} names the id ${quote(id)}, which is not on the page, so this element's ${reference.what} is missing`)
        else if (!referenced(page, id, element)) reporter.add('id-reference', element, `${reference.attribute} names the id ${quote(id)}, which is only in a branch that never shows with this element (the other side of an If, or a list's empty content), so this element's ${reference.what} is missing`)
      }
    }
  }
}

function checkLandmarks(context: RuleContext, layoutGiven: boolean): void {
  const { page, reporter, languages } = context

  const mains = page.elements.filter(element => element.tag === 'main' && element.synthetic !== 'island')
  mains.forEach((main, index) => {
    if (repeated(main.choices) && !main.synthetic) {
      reporter.add('main-one', main, 'This <main> repeats with every item of its list: a page has one main landmark')
      return
    }
    const other = earlierTogether(mains, index)
    if (!other) return
    // Report on the editor's node, not on the layout's own <main> around the page.
    const [target, first] = main.synthetic ? [other, main] : [main, other]
    if (target.synthetic) return
    if (first.synthetic) reporter.add('main-one', target, 'The layout already puts the page in <main>: use <section> or <div> here')
    else reporter.add('main-one', target, 'A page has one <main>, and this is a second one: use <section> or <div>', { related: [first.ref] })
  })
  const hasMain = presence(page.nodes, node => node.kind === 'element' && node.tag === 'main' && node.synthetic !== 'island' ? YES : 'descend')
  const layout = layoutGiven ? '' : ' (unless the layout adds one)'
  if (hasMain === NO) reporter.add('main-missing', null, `The page has no <main>${layout}: put its main content in one, so visitors can jump to it`)
  else if (hasMain === MAYBE) reporter.add('main-missing', null, `The page has a <main> only in some branches${layout}: give it one in every branch`)

  const navs = page.elements.filter(element => element.tag === 'nav' && !element.synthetic)
  const several = navs.some((nav, index) => repeated(nav.choices) || earlierTogether(navs, index) !== undefined)
  if (!several) return
  for (const nav of navs) {
    perLanguage(languages, (language) => {
      const name = elementName(nav, page, language, false)
      if (name === NO) return 'The page has more than one <nav>, and this one has no label: give each a label (aria-label) that says what it is, such as "Main" or "Footer"'
      if (name === MAYBE) return 'The page has more than one <nav>, and this one\'s label is missing in some branches'
      return null
    }, (message, language) => reporter.add('nav-label', nav, `${message}${inLanguage(language)}`, { language: language?.code ?? undefined }))
  }
  for (const language of languages) {
    const seen = new Map<string, RenderedElement>()
    for (const nav of navs) {
      const label = attributeText(nav, 'aria-label', language)
      if (typeof label !== 'string' || !label.trim()) continue
      const key = label.trim().toLowerCase()
      const first = seen.get(key)
      if (first && together(nav, first)) reporter.add('nav-label-unique', nav, `Two navigations have the label ${quote(label)}: give each its own${inLanguage(languages.length > 1 ? language : null)}`, { related: [first.ref], language: languages.length > 1 ? language.code ?? undefined : undefined })
      else if (!first) seen.set(key, nav)
    }
  }
}

export function checkStructure(context: RuleContext, options: { layoutGiven: boolean, reservedIds: ReadonlySet<string> }): void {
  checkNesting(context)
  checkFirstChildren(context)
  checkIds(context, options.reservedIds)
  checkReferences(context)
  checkLandmarks(context, options.layoutGiven)
}
