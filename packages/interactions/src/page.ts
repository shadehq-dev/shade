import { breakpointsInOrder, findVariable, type LengthValue, type StyleSheet } from '@shadestack/styles'
import type { InteractionInfo, NodeTree } from '@shadestack/tree'
import type { BreakpointScope, Interaction, InteractionKeyframe, SiteInteractions, Timing } from './model.ts'
import { milliseconds } from './model.ts'
import {
  INTERACTION_ATTRIBUTE, PAGE_INTERACTIONS_ID, PAGE_VERSION, PLAYABLE_TRIGGERS, readPageInteractions,
  type PageInteraction, type PageInteractions, type PageKeyframe, type PageStep, type PageTrigger, type TranslateUnit, type WidthBand
} from './page-format.ts'
import { flashSteps } from './flashes.ts'
import { nodesById } from './validate.ts'

/*
 * From a site's interactions to what one page needs (decision 0015): the interactions of the trees the page renders
 * (its own, and its components'), with defaults filled in, times in milliseconds and breakpoint scopes as width
 * bands, written as a small JSON the runtime reads. No code is generated. A page without interactions gets nothing,
 * and its renderer loads no runtime.
 *
 * A renderer (B4):
 * 1. calls `pageInteractions(interactions, treeIds, styles)` at publish, with every tree the page can render (decided
 *    when it is published, never per visitor: the JSON is part of the static page, 0017); when it gives null, the
 *    page loads no runtime;
 * 2. writes `data-shade-interaction="<tree id>:<node id>"` (`interactionAttribute`) on every node of
 *    `interactionNodes(interactions, treeId)`, as it writes local styles' `data-s`; the tree refuses every
 *    `data-shade-*` attribute, so only renderers write it;
 * 3. writes `serializePageInteractions(page)` in `<script type="application/json" id="shade-interactions">` and loads
 *    `@shadestack/interactions/runtime`, whose `startPageInteractions()` reads it.
 */

/**
 * What `playInteraction` in a tree may name: `validateTree`'s `interactions` option for that tree. Only the tree's
 * `action` interactions, the ones the runtime's `play(id)` plays: a hover, a click or a scroll interaction starts only
 * as its trigger says, so an island's `load` can't start twenty seconds of a hover's motion, and a tree never names an
 * interaction that would fail each time it runs. For each it gives how long it runs (`{ duration }`, in milliseconds),
 * so the tree holds what one `load` plays to `MAX_LOAD_INTERACTION_MS` in all; false for any other id.
 */
export function interactionLookup(interactions: SiteInteractions, treeId: string): (id: string) => false | InteractionInfo {
  const durations = new Map((Object.hasOwn(interactions.trees, treeId) ? interactions.trees[treeId]! : [])
    .filter(interaction => PLAYABLE_TRIGGERS.includes(interaction.trigger.on))
    .map(interaction => [interaction.id, interactionDuration(interaction)] as const))
  return (id) => {
    const duration = durations.get(id)
    return duration === undefined ? false : { duration }
  }
}

/** How long an interaction runs, in milliseconds: until its last step ends. */
export function interactionDuration(interaction: Pick<Interaction, 'targets' | 'animation'>): number {
  return flashSteps(interaction).reduce((most, step) => Math.max(most, step.start + step.duration * step.iterations), 0)
}

/** The value of `data-shade-interaction` on a node: `page-1:hero01`. */
export const interactionAttribute = (treeId: string, nodeId: string): string => `${treeId}:${nodeId}`

/** The nodes of a tree that interactions start from or animate: the ones a renderer marks with `INTERACTION_ATTRIBUTE`. */
export function interactionNodes(interactions: SiteInteractions, treeId: string): Set<string> {
  const nodes = new Set<string>()
  for (const interaction of Object.hasOwn(interactions.trees, treeId) ? interactions.trees[treeId]! : []) {
    if ('node' in interaction.trigger && interaction.trigger.node !== undefined) nodes.add(interaction.trigger.node)
    for (const target of interaction.targets) nodes.add(target)
  }
  return nodes
}

export { INTERACTION_ATTRIBUTE, PAGE_INTERACTIONS_ID }

/** An interaction whose node is gone from its tree, or is no longer an element. */
export interface BrokenReference {
  interaction: string
  node: string
}

/**
 * What a tree's interactions name that the tree no longer has: saving a tree (platform step 7) removes these
 * interactions, or refuses the save, in the same transaction, so a node given a removed node's id never picks up its
 * interactions.
 */
export function interactionReferences(interactions: SiteInteractions, treeId: string, tree: NodeTree): BrokenReference[] {
  const nodes = nodesById(tree)
  const broken: BrokenReference[] = []
  for (const interaction of Object.hasOwn(interactions.trees, treeId) ? interactions.trees[treeId]! : []) {
    const named = new Set(interactionNodes({ version: interactions.version, trees: { [treeId]: [interaction] } }, treeId))
    for (const node of named) if (nodes.get(node)?.type !== 'element') broken.push({ interaction: interaction.id, node })
  }
  return broken
}

/** A breakpoint or colour variable an interaction uses that the styles no longer have. */
export interface MissingStyle {
  tree: string
  interaction: string
  breakpoint?: string
  variable?: string
}

/**
 * What a site's interactions use of its styles that `styles` doesn't have: breakpoints of their scopes, and colour
 * variables of their keyframes (or ones that are no longer colours). Saving styles that remove them is refused
 * (editor plan C7), as validation would refuse those interactions.
 */
export function missingStyles(interactions: SiteInteractions, styles: StyleSheet): MissingStyle[] {
  const breakpoints = new Set(styles.breakpoints.map(breakpoint => breakpoint.id))
  const missing: MissingStyle[] = []
  for (const [tree, list] of Object.entries(interactions.trees)) {
    for (const interaction of list) {
      for (const breakpoint of new Set(interaction.scope?.breakpoints ?? [])) {
        if (!breakpoints.has(breakpoint)) missing.push({ tree, interaction: interaction.id, breakpoint })
      }
      const frames = interaction.animation.kind === 'keyframes' ? interaction.animation.keyframes : interaction.animation.steps.flatMap(step => step.keyframes)
      const variables = new Set(frames.flatMap(frame => [frame.color?.name, frame.backgroundColor?.name]).filter((name): name is string => !!name))
      for (const variable of variables) {
        if (findVariable(styles, variable)?.variable.type !== 'color') missing.push({ tree, interaction: interaction.id, variable })
      }
    }
  }
  return missing
}

/**
 * The nodes a page's interactions start from or animate, by tree id, then node id: what a renderer gives
 * `resolvePage` as `interactionNodes` for the interactions a page was published with.
 */
export function pageInteractionNodes(page: PageInteractions): Record<string, Record<string, true>> {
  const nodes: Record<string, Record<string, true>> = {}
  for (const interaction of page.interactions) {
    const own = (nodes[interaction.tree] ??= {})
    if ('node' in interaction.trigger && typeof interaction.trigger.node === 'string') own[interaction.trigger.node] = true
    for (const target of interaction.targets) own[target] = true
  }
  return nodes
}

/**
 * The widths a scope covers, as bands: the base is where no breakpoint applies, a breakpoint the widths where it is
 * the one that applies. Drawn with the media queries the styles compile, so the runtime and the styles agree at every
 * width, fractional ones included: desktop-first with 991 and 767 (`(max-width:991px)`, `(max-width:767px)`), the
 * base is where the 991 query doesn't match (`{ above: 991 }`), the 991 one `{ above: 767, atMost: 991 }`, the 767
 * one `{ atMost: 767 }`; mobile-first with 768 and 992, the base `{ below: 768 }`, then `{ atLeast: 768, below: 992 }`
 * and `{ atLeast: 992 }`. Null when the scope covers every width. Breakpoints the styles no longer have are left out.
 */
export function widthBands(styles: Pick<StyleSheet, 'base' | 'breakpoints'>, scope: BreakpointScope): WidthBand[] | null {
  const ordered = breakpointsInOrder(styles)
  const chosen = new Set(scope.breakpoints)
  const bands: WidthBand[] = []
  const desktopFirst = styles.base === 'desktop-first'
  const first = ordered[0]
  if (scope.base) bands.push(!first ? {} : desktopFirst ? { above: first.width } : { below: first.width })
  ordered.forEach((breakpoint, index) => {
    if (!chosen.has(breakpoint.id)) return
    const next = ordered[index + 1]
    bands.push(desktopFirst
      ? { ...(next ? { above: next.width } : {}), atMost: breakpoint.width }
      : { atLeast: breakpoint.width, ...(next ? { below: next.width } : {}) })
  })
  const covered = (scope.base ? 1 : 0) + ordered.filter(breakpoint => chosen.has(breakpoint.id)).length
  return covered === ordered.length + 1 ? null : bands
}

const length = (value: LengthValue | undefined): [number, TranslateUnit] => value ? [value.value, value.unit as TranslateUnit] : [0, 'px']

function pageKeyframe(frame: InteractionKeyframe): PageKeyframe {
  const out: PageKeyframe = {}
  if (frame.offset !== undefined) out.offset = frame.offset
  if (frame.opacity) out.opacity = frame.opacity.value
  if (frame.translateX || frame.translateY) out.translate = [...length(frame.translateX), ...length(frame.translateY)]
  if (frame.scale) out.scale = frame.scale.value
  if (frame.rotate) out.rotate = [frame.rotate.value, frame.rotate.unit]
  if (frame.blur) out.blur = [frame.blur.value, frame.blur.unit as 'px' | 'rem']
  if (frame.color) out.color = frame.color.name
  if (frame.backgroundColor) out.backgroundColor = frame.backgroundColor.name
  return out
}

function pageStep(targets: string[], at: number, keyframes: InteractionKeyframe[], timing: Timing): PageStep {
  return {
    targets,
    at,
    duration: milliseconds(timing.duration),
    delay: timing.delay ? milliseconds(timing.delay) : 0,
    easing: timing.easing ?? 'ease',
    iterations: timing.iterations ?? 1,
    direction: timing.direction ?? 'normal',
    keyframes: keyframes.map(pageKeyframe)
  }
}

function pageTrigger(interaction: Interaction): PageTrigger {
  const trigger = interaction.trigger
  switch (trigger.on) {
    case 'load':
    case 'action':
      return { on: trigger.on }
    case 'hover':
      return { on: 'hover', node: trigger.node }
    case 'click':
      return { on: 'click', node: trigger.node, toggle: trigger.toggle ?? false }
    case 'inView':
      return { on: 'inView', node: trigger.node, threshold: trigger.threshold, once: trigger.once ?? true }
    case 'scrollProgress':
      return trigger.node === undefined
        ? { on: 'scrollProgress', start: trigger.start, end: trigger.end }
        : { on: 'scrollProgress', node: trigger.node, start: trigger.start, end: trigger.end }
  }
}

/** One validated interaction as the runtime reads it; null when its scope no longer covers any width. */
export function pageInteraction(treeId: string, interaction: Interaction, styles: Pick<StyleSheet, 'base' | 'breakpoints'>): PageInteraction | null {
  const animation = interaction.animation
  const steps = animation.kind === 'keyframes'
    ? [pageStep(interaction.targets, 0, animation.keyframes, animation.timing)]
    : animation.steps.map(step => pageStep(step.targets ?? interaction.targets, step.at ? milliseconds(step.at) : 0, step.keyframes, step.timing))
  const out: PageInteraction = {
    tree: treeId,
    id: interaction.id,
    trigger: pageTrigger(interaction),
    targets: interaction.targets,
    steps,
    reducedMotion: interaction.reducedMotion ?? 'opacity'
  }
  if (interaction.scope) {
    const bands = widthBands(styles, interaction.scope)
    if (bands && !bands.length) return null
    if (bands) out.bands = bands
  }
  return out
}

/**
 * What a page needs of a site's validated interactions (`validateInteractions`' copy): the interactions of `treeIds`,
 * or null when there are none, so the page loads no runtime. `treeIds` is every tree the page can render (its own and
 * its components', whatever an If shows), worked out at publish: never the trees one visitor's page showed, which
 * would make the JSON, and the cached page, differ per visitor (0017).
 */
export function pageInteractions(interactions: SiteInteractions, treeIds: readonly string[], styles: Pick<StyleSheet, 'base' | 'breakpoints'>): PageInteractions | null {
  const out: PageInteraction[] = []
  for (const treeId of new Set(treeIds)) {
    if (!Object.hasOwn(interactions.trees, treeId)) continue
    for (const interaction of interactions.trees[treeId]!) {
      const page = pageInteraction(treeId, interaction, styles)
      if (page) out.push(page)
    }
  }
  return out.length ? { version: PAGE_VERSION, interactions: out } : null
}

/** What could close a script element or end a line in old parsers: `<`, `>`, `&`, LINE SEPARATOR and PARAGRAPH SEPARATOR. */
const SCRIPT_UNSAFE = new RegExp(`[<>&${String.fromCharCode(0x2028, 0x2029)}]`, 'g')
const BACKSLASH = String.fromCharCode(0x5C)

/**
 * The page's interactions as JSON for `<script type="application/json">`: `<`, `>`, `&` and the line separators
 * escaped, so nothing in it can close the script element or start a comment there (editor plan rule 3, as JSON-LD).
 */
export function serializePageInteractions(page: PageInteractions): string {
  return JSON.stringify(page).replace(SCRIPT_UNSAFE, character => `${BACKSLASH}u${character.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

/**
 * A page's interactions (as `readPageInteractions` takes them) as the JSON of its page script
 * (`PAGE_INTERACTIONS_ID`), or null: none, or a copy that doesn't read as interactions. Every renderer writes the script
 * from it on the server and starts the runtime in the browser (`bootPageInteractions`).
 */
export function pageInteractionsJson(interactions: unknown): string | null {
  if (!interactions) return null
  try {
    const page = readPageInteractions(interactions)
    return page.interactions.length ? serializePageInteractions(page) : null
  } catch {
    return null
  }
}
