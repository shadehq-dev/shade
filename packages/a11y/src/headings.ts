import { earlierTogether, presence, repeated } from './branches.ts'
import { show, type RuleContext } from './context.ts'
import type { RenderedElement, RenderedNode } from './render.ts'
import { elementName, inLanguage, MAYBE, NO, perLanguage, YES } from './text.ts'

/*
 * Headings (WCAG 1.3.1, 2.4.6): levels go down one at a time, one `h1` per page, and no empty heading. Read on the
 * rendered page, so a heading in a component and one in the page around it count together, and in every branch: an
 * `h4` after an If whose `then` has an `h2` and whose `else` has none skips a level when the condition is false.
 *
 * Heading order is a walk in document order with the set of levels the previous heading may have had (0: none
 * yet). An If gives the union of its branches; an Each its items repeated until nothing changes (a heading at the
 * end of one item comes before the start of the next), with its `empty` branch. Each list is walked once per
 * level it can be entered with, so the walk stays linear in the page.
 */

const LEVEL = /^h([1-6])$/

/** A heading's level, 0 for any other element. */
export function headingLevel(element: RenderedElement): number {
  if (element.synthetic) return 0
  const match = LEVEL.exec(element.tag)
  return match ? Number(match[1]) : 0
}

const bit = (level: number) => 1 << level

export function checkHeadings(context: RuleContext): void {
  const { page, reporter, languages } = context
  const skips = new Map<RenderedElement, Set<number>>()
  const memo = new WeakMap<readonly RenderedNode[], Map<number, number>>()

  const run = (list: readonly RenderedNode[], mask: number): number => {
    let out = 0
    for (let level = 0; level <= 6; level++) if (mask & bit(level)) out |= single(list, level)
    return out
  }

  const single = (list: readonly RenderedNode[], level: number): number => {
    let byLevel = memo.get(list)
    if (!byLevel) {
      byLevel = new Map()
      memo.set(list, byLevel)
    }
    const known = byLevel.get(level)
    if (known !== undefined) return known
    let mask = bit(level)
    for (const node of list) mask = step(node, mask)
    byLevel.set(level, mask)
    return mask
  }

  const step = (node: RenderedNode, mask: number): number => {
    switch (node.kind) {
      case 'element': {
        const level = headingLevel(node)
        if (!level) return run(node.children, mask)
        for (let previous = 1; previous <= 6; previous++) {
          if (mask & bit(previous) && level > previous + 1) {
            const set = skips.get(node) ?? new Set()
            set.add(previous)
            skips.set(node, set)
          }
        }
        // A heading holds phrasing content only, so no other heading.
        return bit(level)
      }
      case 'if':
        return run(node.then, mask) | run(node.else, mask)
      case 'each': {
        let items = run(node.items, mask)
        for (;;) {
          const next = items | run(node.items, items)
          if (next === items) break
          items = next
        }
        return items | run(node.empty, mask)
      }
      default:
        return mask
    }
  }

  run(page.nodes, bit(0))

  for (const [heading, previous] of skips) {
    const levels = [...previous].sort((a, b) => a - b)
    const after = levels.map(at => show(`h${at}`)).join(' or ')
    const branches = levels.length > 1 ? ' (depending on the branches before it)' : ''
    reporter.add('heading-order', heading, `This ${show(heading.tag)} skips a level: it comes after an ${after}${branches}. Use ${show(`h${Math.max(...levels) + 1}`)}, and style it with a class if it should look different`)
  }

  // One h1 per page, components and repeated content counted.
  const ones = page.elements.filter(element => headingLevel(element) === 1)
  ones.forEach((heading, index) => {
    if (repeated(heading.choices)) {
      reporter.add('heading-one', heading, 'This <h1> repeats with every item of its list, and a page has one <h1>: use <h2> or lower inside the list')
      return
    }
    const first = earlierTogether(ones, index)
    if (first) reporter.add('heading-one', heading, 'A page has one <h1>, and this is a second one: use <h2> or lower. If only one of them shows at a time, put them in one If and its Else', { related: [first.ref] })
  })

  const hasOne = presence(page.nodes, node => node.kind === 'element' && headingLevel(node) === 1 ? YES : 'descend')
  if (hasOne === NO) reporter.add('heading-missing', null, 'The page has no <h1>: give its main heading level 1')
  else if (hasOne === MAYBE) reporter.add('heading-missing', null, 'The page has an <h1> only in some branches (a condition that is false, a list without items): give it one in every branch')

  for (const heading of page.elements) {
    if (!headingLevel(heading)) continue
    perLanguage(languages, (language) => {
      const name = elementName(heading, page, language, true)
      if (name === NO) return `This ${show(heading.tag)} is empty: give it text`
      if (name === MAYBE) return `This ${show(heading.tag)} is empty in some branches (a condition that is false, a list without items): give it text in every branch`
      return null
    }, (message, language) => reporter.add('heading-empty', heading, `${message}${inLanguage(language)}`, { language: language?.code ?? undefined }))
  }
}
