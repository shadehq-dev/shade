/*
 * The interactions runtime (decision 0015): one small script, in plain TypeScript on the Web Animations API, that a
 * renderer (B4) loads only on pages with interactions. It reads the page's interactions as JSON (`page.ts` writes
 * them; no code is generated), binds their triggers to the elements a renderer marked with
 * `data-shade-interaction="<tree id>:<node id>"` and plays their keyframes and timelines.
 *
 * - **Triggers**: `load` (when the runtime starts), `hover` (pointer over, or focus inside, so the keyboard gets it
 *   too; leaving plays it back), `click` (only on elements that are already interactive, which browsers also click
 *   from the keyboard; the runtime never makes a `div` clickable, adds a `tabindex` or a role), `inView` (from a
 *   threshold of the element in view), `scrollProgress` (the page's scroll, or an element's way through the viewport,
 *   between a start and an end) and `action` (only `play(id)`, for an island's `playInteraction`, which plays no
 *   other kind).
 * - **Targets** are found from the element that triggered: the nearest ones (the same card in a loop, the same
 *   instance of a component), else every one on the page.
 * - **Reduced motion** (`prefers-reduced-motion: reduce`), read every time something plays (an animation built before
 *   the visitor changed it is built again, from where it was): `opacity` drops movement (translate, scale, rotate,
 *   blur) and keeps opacity and colours, `end` shows the end at once, `skip` plays nothing.
 * - **Breakpoints**: an interaction scoped to some widths plays only there, and stops (its animations cancelled, the
 *   element back to its styles) when the page leaves them.
 * - `stop()` removes every listener and observer and cancels every animation. What fails while starting is reported
 *   and leaves nothing bound; an animation the browser refuses is reported, never thrown from a listener.
 *
 * This file imports nothing, so a renderer can bundle it on its own, and nothing it reads becomes code: the JSON is
 * checked again here (`readPageInteractions`), every string from a list or a narrow pattern, every number finite and
 * in range, and keyframes are built from those parts only.
 */

/** The attribute a renderer writes on each node an interaction triggers on or targets: `<tree id>:<node id>`. */
export const INTERACTION_ATTRIBUTE = 'data-shade-interaction'
/** The id of the `<script type="application/json">` holding the page's interactions, for `startPageInteractions`. */
export const PAGE_INTERACTIONS_ID = 'shade-interactions'
export const PAGE_VERSION = 1

/** The easings an interaction may use, by name, and what each is in CSS. A fixed list: no free `cubic-bezier()`. */
export const EASINGS = {
  'linear': 'linear',
  'ease': 'ease',
  'ease-in': 'ease-in',
  'ease-out': 'ease-out',
  'ease-in-out': 'ease-in-out',
  'ease-in-cubic': 'cubic-bezier(0.32,0,0.67,0)',
  'ease-out-cubic': 'cubic-bezier(0.33,1,0.68,1)',
  'ease-in-out-cubic': 'cubic-bezier(0.65,0,0.35,1)',
  'ease-in-back': 'cubic-bezier(0.36,0,0.66,-0.56)',
  'ease-out-back': 'cubic-bezier(0.34,1.56,0.64,1)'
} as const
export type Easing = keyof typeof EASINGS
export const EASING_NAMES = Object.keys(EASINGS) as Easing[]

export const TRANSLATE_UNITS = ['px', 'rem', 'em', '%', 'vw', 'vh'] as const
export type TranslateUnit = typeof TRANSLATE_UNITS[number]
export const ROTATE_UNITS = ['deg', 'turn'] as const
export type RotateUnit = typeof ROTATE_UNITS[number]
export const BLUR_UNITS = ['px', 'rem'] as const
export type BlurUnit = typeof BLUR_UNITS[number]
export const DIRECTIONS = ['normal', 'alternate'] as const
export type Direction = typeof DIRECTIONS[number]
/**
 * What an interaction does under `prefers-reduced-motion: reduce`. Nothing animates over time then: `opacity` (the
 * default) keeps the opacity and colour changes, drops movement (translate, scale, rotate, blur) and goes straight to
 * the end state; `end` goes straight to the whole end state, movement's included; `skip` plays nothing. There is no
 * choice that ignores the setting.
 */
export const REDUCED_MOTION = ['opacity', 'end', 'skip'] as const
export type ReducedMotion = typeof REDUCED_MOTION[number]
export const TRIGGERS = ['load', 'hover', 'click', 'inView', 'scrollProgress', 'action'] as const
export type TriggerName = typeof TRIGGERS[number]
/** What `play(id)`, and so an island's `playInteraction`, may play: only interactions made for it. */
export const PLAYABLE_TRIGGERS: readonly TriggerName[] = ['action']
/**
 * What no visitor starts: `load`, `inView`, and `action`, which an island's `load` may run. It stops within
 * `MAX_SELF_STARTED_MS` (WCAG 2.2.2); hover, click and scroll progress may run up to `RANGES.time`.
 */
export const SELF_STARTED_TRIGGERS: readonly TriggerName[] = ['load', 'inView', 'action']
export const MAX_SELF_STARTED_MS = 5000

/** The ranges every value is kept in, here and when interactions are saved (`validate.ts`). */
export const RANGES = {
  translate: 10_000,
  scale: 10,
  rotateDeg: 3600,
  rotateTurn: 10,
  blur: 100,
  /** Milliseconds: a step's duration, delay and start, and a whole timeline. */
  time: 20_000,
  iterations: 10
} as const

/** The most of each part a page's interactions may have. */
export const PAGE_LIMITS = { interactions: 512, targets: 16, steps: 16, keyframes: 8, bands: 9 } as const

/** One keyframe, its parts typed: a length is `[number, unit]`, a colour the name of a colour variable. */
export interface PageKeyframe {
  /** Where it stands in its step, 0–1; absent: spread evenly, as CSS does. */
  offset?: number
  opacity?: number
  /** x, its unit, y, its unit. A part the interaction left unset is 0. */
  translate?: [number, TranslateUnit, number, TranslateUnit]
  scale?: number
  rotate?: [number, RotateUnit]
  blur?: [number, BlurUnit]
  /** A colour variable's name (`--<name>`). */
  color?: string
  backgroundColor?: string
}

/** One step of a timeline: keyframes for some of the interaction's targets, from `at` milliseconds into it. */
export interface PageStep {
  targets: string[]
  at: number
  duration: number
  delay: number
  easing: Easing
  iterations: number
  direction: Direction
  keyframes: PageKeyframe[]
}

export type PageTrigger
  = | { on: 'load' }
    | { on: 'action' }
    | { on: 'hover', node: string }
    | { on: 'click', node: string, toggle: boolean }
    | { on: 'inView', node: string, threshold: number, once: boolean }
    | { on: 'scrollProgress', node?: string, start: number, end: number }

/**
 * A range of viewport widths in CSS pixels, drawn with the styles' own media queries, so the two never disagree and
 * no width (991.5 px at a browser zoom) falls between two bands: `atLeast` is `(min-width)`, `below` its opposite,
 * `atMost` is `(max-width)` and `above` its opposite. Desktop-first bands use `above` and `atMost`, mobile-first
 * ones `atLeast` and `below`. No part: every width.
 */
export interface WidthBand {
  atLeast?: number
  below?: number
  atMost?: number
  above?: number
}

/** One interaction as the runtime reads it. */
export interface PageInteraction {
  /** The tree its nodes are in (a page's, a component's). */
  tree: string
  id: string
  trigger: PageTrigger
  /** Every node it animates (its steps' targets are among them). */
  targets: string[]
  steps: PageStep[]
  /** The widths it plays at; absent: every width. */
  bands?: WidthBand[]
  reducedMotion: ReducedMotion
}

export interface PageInteractions {
  version: typeof PAGE_VERSION
  interactions: PageInteraction[]
}

export type InteractionErrorCode
  = | 'format' // the page's JSON isn't interactions this runtime reads
    | 'unknown' // play(id) named an interaction the page doesn't have
    | 'ambiguous' // play(id) without a tree, and two trees on the page have that id
    | 'not-playable' // play(id) of an interaction that isn't an `action` one
    | 'not-interactive' // a click trigger on an element that isn't a button, link, summary or such
    | 'animation' // the browser refused an animation (`element.animate()` threw)
    | 'start' // starting the interactions failed part way; nothing was left bound

export class InteractionError extends Error {
  override readonly name = 'InteractionError'
  constructor(readonly code: InteractionErrorCode, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause })
  }
}

/* -------------------------------------------------------------------------------------------------------------- */
/* Reading the page's JSON                                                                                         */
/* -------------------------------------------------------------------------------------------------------------- */

/** A tree id, node id or interaction id: the tree's and the styles' narrow pattern. */
export const PAGE_NAME = /^[A-Za-z0-9_-]{1,64}$/
/** A colour variable's name, as styles write it, never under SHADE's own `shade-` prefix. */
export const PAGE_VARIABLE = /^(?!shade-)[a-z][a-z0-9-]{0,63}$/i

type Json = Record<string, unknown>
const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const fail = (path: string, message: string): never => {
  throw new InteractionError('format', `Interactions ${path}: ${message}`)
}

function record(value: unknown, path: string, allowed: readonly string[]): Json {
  if (!isRecord(value)) return fail(path, 'expected an object')
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail(path, `unknown key ${JSON.stringify(key.slice(0, 40))}`)
  return value
}

function list(value: unknown, path: string, min: number, max: number): unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) return fail(path, `expected a list of ${min}–${max}`)
  return value
}

function number(value: unknown, path: string, min: number, max: number, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    return fail(path, `expected a number from ${min} to ${max}`)
  }
  return value
}

function oneOf<T extends string>(value: unknown, options: readonly T[], path: string): T {
  if (typeof value !== 'string' || !(options as readonly string[]).includes(value)) return fail(path, `expected one of ${options.join(', ')}`)
  return value as T
}

function name(value: unknown, path: string, pattern = PAGE_NAME): string {
  if (typeof value !== 'string' || !pattern.test(value)) return fail(path, 'expected a name')
  return value
}

const optional = <T>(value: unknown, read: (value: unknown) => T): T | undefined => value === undefined ? undefined : read(value)

function readKeyframe(value: unknown, path: string): PageKeyframe {
  const frame = record(value, path, ['offset', 'opacity', 'translate', 'scale', 'rotate', 'blur', 'color', 'backgroundColor'])
  const out: PageKeyframe = {}
  const offset = optional(frame.offset, v => number(v, `${path}.offset`, 0, 1))
  if (offset !== undefined) out.offset = offset
  const opacity = optional(frame.opacity, v => number(v, `${path}.opacity`, 0, 1))
  if (opacity !== undefined) out.opacity = opacity
  if (frame.translate !== undefined) {
    const [x, xUnit, y, yUnit] = list(frame.translate, `${path}.translate`, 4, 4)
    out.translate = [
      number(x, `${path}.translate.0`, -RANGES.translate, RANGES.translate), oneOf(xUnit, TRANSLATE_UNITS, `${path}.translate.1`),
      number(y, `${path}.translate.2`, -RANGES.translate, RANGES.translate), oneOf(yUnit, TRANSLATE_UNITS, `${path}.translate.3`)
    ]
  }
  const scale = optional(frame.scale, v => number(v, `${path}.scale`, 0, RANGES.scale))
  if (scale !== undefined) out.scale = scale
  if (frame.rotate !== undefined) {
    const [amount, unit] = list(frame.rotate, `${path}.rotate`, 2, 2)
    const rotateUnit = oneOf(unit, ROTATE_UNITS, `${path}.rotate.1`)
    const most = rotateUnit === 'deg' ? RANGES.rotateDeg : RANGES.rotateTurn
    out.rotate = [number(amount, `${path}.rotate.0`, -most, most), rotateUnit]
  }
  if (frame.blur !== undefined) {
    const [amount, unit] = list(frame.blur, `${path}.blur`, 2, 2)
    out.blur = [number(amount, `${path}.blur.0`, 0, RANGES.blur), oneOf(unit, BLUR_UNITS, `${path}.blur.1`)]
  }
  const color = optional(frame.color, v => name(v, `${path}.color`, PAGE_VARIABLE))
  if (color !== undefined) out.color = color
  const background = optional(frame.backgroundColor, v => name(v, `${path}.backgroundColor`, PAGE_VARIABLE))
  if (background !== undefined) out.backgroundColor = background
  return out
}

function readTrigger(value: unknown, path: string): PageTrigger {
  const on = oneOf(isRecord(value) ? value.on : undefined, TRIGGERS, `${path}.on`)
  switch (on) {
    case 'load':
    case 'action':
      record(value, path, ['on'])
      return { on }
    case 'hover':
      return { on, node: name(record(value, path, ['on', 'node']).node, `${path}.node`) }
    case 'click': {
      const trigger = record(value, path, ['on', 'node', 'toggle'])
      if (typeof trigger.toggle !== 'boolean') fail(`${path}.toggle`, 'expected true or false')
      return { on, node: name(trigger.node, `${path}.node`), toggle: trigger.toggle as boolean }
    }
    case 'inView': {
      const trigger = record(value, path, ['on', 'node', 'threshold', 'once'])
      if (typeof trigger.once !== 'boolean') fail(`${path}.once`, 'expected true or false')
      return { on, node: name(trigger.node, `${path}.node`), threshold: number(trigger.threshold, `${path}.threshold`, 0, 1), once: trigger.once as boolean }
    }
    case 'scrollProgress': {
      const trigger = record(value, path, ['on', 'node', 'start', 'end'])
      const start = number(trigger.start, `${path}.start`, 0, 1)
      const end = number(trigger.end, `${path}.end`, 0, 1)
      if (end <= start) fail(path, 'the end comes after the start')
      const node = optional(trigger.node, v => name(v, `${path}.node`))
      return node === undefined ? { on, start, end } : { on, node, start, end }
    }
  }
}

function readStep(value: unknown, path: string, targets: ReadonlySet<string>): PageStep {
  const step = record(value, path, ['targets', 'at', 'duration', 'delay', 'easing', 'iterations', 'direction', 'keyframes'])
  const keyframes = list(step.keyframes, `${path}.keyframes`, 1, PAGE_LIMITS.keyframes).map((frame, index) => readKeyframe(frame, `${path}.keyframes.${index}`))
  // `animate()` throws on offsets that go back, so they are refused here, before anything is bound.
  let last = 0
  keyframes.forEach((frame, index) => {
    if (frame.offset === undefined) return
    if (frame.offset < last) fail(`${path}.keyframes.${index}.offset`, 'offsets in order')
    last = frame.offset
  })
  return {
    targets: list(step.targets, `${path}.targets`, 1, PAGE_LIMITS.targets).map((target, index) => {
      const node = name(target, `${path}.targets.${index}`)
      return targets.has(node) ? node : fail(`${path}.targets.${index}`, 'not one of the interaction\'s targets')
    }),
    at: number(step.at, `${path}.at`, 0, RANGES.time),
    duration: number(step.duration, `${path}.duration`, 0, RANGES.time),
    delay: number(step.delay, `${path}.delay`, 0, RANGES.time),
    easing: oneOf(step.easing, EASING_NAMES, `${path}.easing`),
    iterations: number(step.iterations, `${path}.iterations`, 1, RANGES.iterations, true),
    direction: oneOf(step.direction, DIRECTIONS, `${path}.direction`),
    keyframes
  }
}

const BAND_PARTS = ['atLeast', 'below', 'atMost', 'above'] as const

function readBand(value: unknown, path: string): WidthBand {
  const band = record(value, path, BAND_PARTS)
  const out: WidthBand = {}
  for (const part of BAND_PARTS) {
    const width = optional(band[part], v => number(v, `${path}.${part}`, 0, 100_000, true))
    if (width !== undefined) out[part] = width
  }
  if (out.atLeast !== undefined && out.below !== undefined && out.below <= out.atLeast) fail(path, 'the band holds no width')
  if (out.above !== undefined && out.atMost !== undefined && out.atMost <= out.above) fail(path, 'the band holds no width')
  return out
}

/**
 * Reads the page's interactions as `page.ts` writes them, checking them again: they reach the browser as JSON, and a
 * stale or edited copy must not become anything else. Throws an `InteractionError` (`format`) when they aren't.
 */
export function readPageInteractions(value: unknown): PageInteractions {
  const page = record(value, '', ['version', 'interactions'])
  if (page.version !== PAGE_VERSION) fail('version', `expected ${PAGE_VERSION}`)
  const seen = new Set<string>()
  const interactions = list(page.interactions, 'interactions', 0, PAGE_LIMITS.interactions).map((value, index): PageInteraction => {
    const path = `interactions.${index}`
    const item = record(value, path, ['tree', 'id', 'trigger', 'targets', 'steps', 'bands', 'reducedMotion'])
    const tree = name(item.tree, `${path}.tree`)
    const id = name(item.id, `${path}.id`)
    if (seen.has(`${tree}:${id}`)) fail(`${path}.id`, 'two interactions of one tree have this id')
    seen.add(`${tree}:${id}`)
    const targets = list(item.targets, `${path}.targets`, 1, PAGE_LIMITS.targets).map((target, at) => name(target, `${path}.targets.${at}`))
    const known = new Set(targets)
    const out: PageInteraction = {
      tree,
      id,
      trigger: readTrigger(item.trigger, `${path}.trigger`),
      targets,
      steps: list(item.steps, `${path}.steps`, 1, PAGE_LIMITS.steps).map((step, at) => readStep(step, `${path}.steps.${at}`, known)),
      reducedMotion: oneOf(item.reducedMotion, REDUCED_MOTION, `${path}.reducedMotion`)
    }
    if (item.bands !== undefined) out.bands = list(item.bands, `${path}.bands`, 1, PAGE_LIMITS.bands).map((band, at) => readBand(band, `${path}.bands.${at}`))
    const total = totalTime(out.steps)
    if (total > RANGES.time) fail(`${path}.steps`, `a timeline lasts at most ${RANGES.time} ms`)
    if (SELF_STARTED_TRIGGERS.includes(out.trigger.on) && total > MAX_SELF_STARTED_MS) fail(`${path}.steps`, `what starts by itself lasts at most ${MAX_SELF_STARTED_MS} ms`)
    return out
  })
  return { version: PAGE_VERSION, interactions }
}

/** How long a timeline runs, in milliseconds: until its last step ends. */
export function totalTime(steps: readonly Pick<PageStep, 'at' | 'delay' | 'duration' | 'iterations'>[]): number {
  return steps.reduce((most, step) => Math.max(most, step.at + step.delay + step.duration * step.iterations), 0)
}

/**
 * Where keyframes stand (0–1), as CSS computes it: the first at 0 and the last at 1 unless they say otherwise (a lone
 * keyframe at 1), the ones without an offset spread evenly between their neighbours.
 */
export function computedOffsets(frames: readonly { offset?: number | undefined }[]): number[] {
  const out: (number | undefined)[] = frames.map(frame => frame.offset)
  const lastIndex = out.length - 1
  if (lastIndex < 0) return []
  if (lastIndex > 0 && out[0] === undefined) out[0] = 0
  if (out[lastIndex] === undefined) out[lastIndex] = 1
  for (let index = 1; index < lastIndex; index++) {
    if (out[index] !== undefined) continue
    let next = index
    while (out[next] === undefined) next++
    const from = out[index - 1]!
    const to = out[next]!
    for (let at = index; at < next; at++) out[at] = from + (to - from) * (at - index + 1) / (next - index + 1)
    index = next
  }
  return out as number[]
}

/** One media query a band is drawn with, and whether the band is where it doesn't match. */
export interface BandCondition {
  query: string
  not: boolean
}

/**
 * A band's media queries, the ones the styles compile (`(max-width:991px)` desktop-first, `(min-width:768px)`
 * mobile-first): `{ above: 767, atMost: 991 }` is where `(max-width: 767px)` doesn't match and `(max-width: 991px)`
 * does. A width matches a query or doesn't, so bands drawn this way leave no gap between them.
 */
export function bandConditions(band: WidthBand): BandCondition[] {
  const out: BandCondition[] = []
  if (band.atLeast !== undefined) out.push({ query: `(min-width: ${band.atLeast}px)`, not: false })
  if (band.below !== undefined) out.push({ query: `(min-width: ${band.below}px)`, not: true })
  if (band.atMost !== undefined) out.push({ query: `(max-width: ${band.atMost}px)`, not: false })
  if (band.above !== undefined) out.push({ query: `(max-width: ${band.above}px)`, not: true })
  return out
}

/* -------------------------------------------------------------------------------------------------------------- */
/* The runtime                                                                                                     */
/* -------------------------------------------------------------------------------------------------------------- */

/** What the runtime needs of a media query list. */
export interface MediaQueryListLike {
  readonly matches: boolean
  addEventListener: (type: 'change', listener: () => void) => void
  removeEventListener: (type: 'change', listener: () => void) => void
}

/** What the runtime needs of an intersection observer. */
export interface IntersectionObserverLike {
  observe: (target: Element) => void
  unobserve: (target: Element) => void
  disconnect: () => void
}

/**
 * The browser as the runtime uses it, so tests can give it a fake one. `startInteractions` fills in what is left
 * out from the page's own window.
 */
export interface InteractionHost {
  document: {
    querySelectorAll: (selectors: string) => ArrayLike<Element>
    documentElement: { scrollHeight: number }
  }
  window: {
    addEventListener: (type: string, listener: () => void, options?: AddEventListenerOptions) => void
    removeEventListener: (type: string, listener: () => void) => void
    readonly scrollY: number
    readonly innerHeight: number
  }
  matchMedia: (query: string) => MediaQueryListLike
  /** Absent in a browser without it: `inView` interactions then don't hide or play anything. */
  IntersectionObserver?: new (callback: (entries: IntersectionObserverEntry[]) => void, options: IntersectionObserverInit) => IntersectionObserverLike
  requestAnimationFrame: (callback: () => void) => number
  cancelAnimationFrame: (handle: number) => void
  /** Where the runtime reports what it can't do (default: `reportError`, which the error log's `reportErrors` sees). */
  onError: (error: unknown) => void
}

export interface PlayOptions {
  /** The tree the interaction is in, when several trees on the page might have the id. */
  tree?: string
  /** The element whose action plays it: its nearest targets are the ones animated. */
  from?: Element
}

export interface InteractionsRuntime {
  /**
   * Plays an `action` interaction from its start (an island's `playInteraction`). Rejects, never throws, with an
   * `InteractionError`: `unknown` when the page has no such interaction, `ambiguous` when two trees have it and `tree`
   * isn't given, `not-playable` when it isn't an `action` interaction (the others start only as their trigger says).
   * Resolves when it has finished (at once when reduced motion or its breakpoints skip it).
   */
  play: (id: string, options?: PlayOptions) => Promise<void>
  /** Removes every listener and observer and cancels every animation, leaving the elements as their styles say. */
  stop: () => void
}

const REDUCED_QUERY = '(prefers-reduced-motion: reduce)'
const nodeKey = (tree: string, node: string) => `${tree}:${node}`
/** The selector of a node's elements. Tree and node ids are from `PAGE_NAME`, so nothing can close the quotes. */
const nodeSelector = (tree: string, node: string) => `[${INTERACTION_ATTRIBUTE}="${nodeKey(tree, node)}"]`

/** The input types a click reaches from the keyboard, as it does on buttons, links and summaries. */
const CLICKABLE_INPUTS: ReadonlySet<string> = new Set(['button', 'submit', 'reset', 'checkbox', 'radio'])

/**
 * Whether `element` is interactive already, so browsers click it from the keyboard (Enter, Space) and assistive
 * technology announces it: a button, a link with an address, a summary, a button-like input. A `tabindex` or a role
 * doesn't count: the runtime never makes a `div` clickable.
 */
export function takesClicks(element: Element): boolean {
  switch (element.tagName.toLowerCase()) {
    case 'button':
    case 'summary':
      return true
    case 'a':
      return element.hasAttribute('href')
    case 'input':
      return CLICKABLE_INPUTS.has((element.getAttribute('type') ?? 'text').toLowerCase())
    default:
      return false
  }
}

const css = (amount: number, unit: string) => `${amount}${unit}`

/** A keyframe for `animate()`, from typed parts only; null when reduced motion leaves nothing of it. */
function keyframe(frame: PageKeyframe, movement: boolean): Keyframe | null {
  const out: Keyframe = {}
  if (frame.opacity !== undefined) out.opacity = frame.opacity
  if (frame.color !== undefined) out.color = `var(--${frame.color})`
  if (frame.backgroundColor !== undefined) out.backgroundColor = `var(--${frame.backgroundColor})`
  if (movement) {
    if (frame.translate) out.translate = `${css(frame.translate[0], frame.translate[1])} ${css(frame.translate[2], frame.translate[3])}`
    if (frame.scale !== undefined) out.scale = String(frame.scale)
    if (frame.rotate) out.rotate = css(frame.rotate[0], frame.rotate[1])
    if (frame.blur) out.filter = `blur(${css(frame.blur[0], frame.blur[1])})`
  }
  if (!Object.keys(out).length) return null
  if (frame.offset !== undefined) out.offset = frame.offset
  return out
}

/**
 * A step's keyframes for `animate()`. When reduced motion leaves some out, the others keep the offsets they had, so
 * what is left changes at the same times (and a lone keyframe isn't moved to the end, which would play it backwards).
 */
function stepFrames(step: PageStep, movement: boolean): Keyframe[] {
  const built = step.keyframes.map(frame => keyframe(frame, movement))
  const kept = built.filter((frame): frame is Keyframe => frame !== null)
  if (kept.length === built.length) return kept
  const offsets = computedOffsets(step.keyframes)
  return built.flatMap((frame, index) => frame ? [{ ...frame, offset: offsets[index]! }] : [])
}

/** Where an interaction plays: its bands, each a set of media queries that all have to say so. */
interface Scope {
  matches: () => boolean
  lists: MediaQueryListLike[]
}

function scopeOf(host: InteractionHost, bands: readonly WidthBand[]): Scope {
  const lists = new Map<string, MediaQueryListLike>()
  const conditions = bands.map(band => bandConditions(band).map(({ query, not }) => {
    let list = lists.get(query)
    if (!list) lists.set(query, list = host.matchMedia(query))
    return { list, not }
  }))
  return {
    matches: () => conditions.some(band => band.every(({ list, not }) => list.matches !== not)),
    lists: [...lists.values()]
  }
}

interface Prepared {
  page: PageInteraction
  total: number
  /** Its breakpoints; null when it plays at every width. */
  scope: Scope | null
  /** Its animations per element that triggered it (null: the page). */
  runs: Map<Element | null, Run>
}

/** The animations of one interaction from one element, kept together so they play, reverse and seek as one. */
class Run {
  animations: Animation[] = []
  /** The element of each of `animations`, in the same order. */
  private elements: Element[] = []
  built = false
  /** Another run of this interaction took some of its elements (`giveUp`): playing it again takes them back. */
  private taken = false
  /** For `inView`: it has been seen, and played forward. */
  shown = false
  /** The elements it animates. */
  animated: ReadonlySet<Element> = new Set()
  /** What reduced motion was when it was built, and whether that made it show the end at once. */
  private reduced = false
  private atOnce = false
  private forwardNext = true

  constructor(private readonly host: InteractionHost, private readonly item: Prepared, private readonly from: Element | null) {}

  /** The elements of a target node nearest to the element that triggered, else every one on the page. */
  private find(node: string): Element[] {
    const selector = nodeSelector(this.item.page.tree, node)
    const wanted = nodeKey(this.item.page.tree, node)
    for (let scope = this.from; scope; scope = scope.parentElement) {
      if (scope.getAttribute(INTERACTION_ATTRIBUTE) === wanted) return [scope]
      const found = Array.from(scope.querySelectorAll(selector))
      if (found.length) return found
    }
    return Array.from(this.host.document.querySelectorAll(selector))
  }

  /**
   * Creates the animations, paused or playing. False when there is nothing to animate (reduced motion's `skip`), or
   * when the browser refused an animation, which is reported, never thrown (this runs in event listeners).
   */
  build(paused: boolean): boolean {
    this.cancel()
    this.built = true
    this.taken = false
    const reduced = this.host.matchMedia(REDUCED_QUERY).matches
    const mode = this.item.page.reducedMotion
    this.reduced = reduced
    // Under reduced motion nothing animates over time: what is kept goes straight to the end state.
    this.atOnce = reduced
    if (reduced && mode === 'skip') return false
    const movement = !reduced || mode === 'end'
    const planned: { element: Element, frames: Keyframe[], timing: KeyframeAnimationOptions }[] = []
    for (const step of this.item.page.steps) {
      const frames = stepFrames(step, movement)
      if (!frames.length) continue
      const start = step.at + step.delay
      const timing: KeyframeAnimationOptions = this.atOnce
        ? { duration: 0, iterations: step.iterations, direction: step.direction, fill: 'both' }
        : {
            duration: step.duration,
            delay: start,
            // Every animation of the run ends together, so playing them back keeps them in step.
            endDelay: this.item.total - start - step.duration * step.iterations,
            easing: EASINGS[step.easing],
            iterations: step.iterations,
            direction: step.direction,
            fill: 'both'
          }
      for (const node of step.targets) for (const element of this.find(node)) planned.push({ element, frames, timing })
    }
    this.animated = new Set(planned.map(({ element }) => element))
    // Another run of this interaction on the same elements (repeated trigger elements whose targets are the page's
    // one title, a play from an element whose targets were the page's) gives those elements up, and keeps the rest
    // and its place: animations never pile up on an element, and two runs never take an element back and forth on
    // every scroll frame (only playing a run again, never seeking it, takes its elements back).
    for (const other of new Set(this.item.runs.values())) if (other !== this) other.giveUp(this.animated)
    try {
      for (const { element, frames, timing } of planned) {
        const animation = element.animate(frames, timing)
        if (paused) animation.pause()
        this.animations.push(animation)
        this.elements.push(element)
      }
    } catch (error) {
      this.cancel()
      this.host.onError(new InteractionError('animation', `Interaction ${this.item.page.id}: the browser refused its animation (${error instanceof Error ? error.name : 'error'})`, error))
      return false
    }
    return this.animations.length > 0
  }

  /**
   * Builds it again, from where it stood, when the visitor's reduced-motion setting changed since it was built:
   * reduced motion is read every time something plays, also when it plays animations built before.
   */
  private refresh(): void {
    if (!this.built || this.host.matchMedia(REDUCED_QUERY).matches === this.reduced) return
    const first = this.animations[0]
    const rate = first?.playbackRate ?? 1
    const time = first && typeof first.currentTime === 'number' ? first.currentTime : 0
    const fraction = this.atOnce ? (rate < 0 ? 0 : 1) : this.item.total > 0 ? Math.min(1, Math.max(0, time / this.item.total)) : 1
    const forwardNext = this.forwardNext
    this.build(true)
    this.forwardNext = forwardNext
    for (const animation of this.animations) animation.currentTime = this.atOnce ? 0 : fraction * this.item.total
  }

  /** Plays towards the end from where it is. */
  forward(): void {
    this.refresh()
    if (!this.animations.length || this.taken) {
      this.build(false)
      return
    }
    for (const animation of this.animations) {
      if (animation.playbackRate < 0) animation.reverse()
      else if (animation.playState === 'paused') animation.play()
    }
  }

  /** Plays back towards the start from where it is. */
  backward(): void {
    this.refresh()
    for (const animation of this.animations) {
      if (animation.playbackRate > 0) animation.reverse()
      else if (animation.playState === 'paused') animation.play()
    }
  }

  restart(): void {
    this.build(false)
  }

  /** Forward on one click, back on the next. */
  toggle(): void {
    if (this.forwardNext) this.forward()
    else this.backward()
    this.forwardNext = !this.forwardNext
  }

  /** Shows the point `fraction` (0–1) of the way through, for the scroll. */
  seek(fraction: number): void {
    this.refresh()
    if (!this.built && !this.build(true)) return
    for (const animation of this.animations) animation.currentTime = fraction * this.item.total
  }

  cancel(): void {
    for (const animation of this.animations) animation.cancel()
    this.animations = []
    this.elements = []
    this.animated = new Set()
    this.forwardNext = true
  }

  /** Cancels its animations of `elements`, which another run animates now, keeping the others as they are. */
  giveUp(elements: ReadonlySet<Element>): void {
    if (![...this.animated].some(element => elements.has(element))) return
    const animations: Animation[] = []
    const kept: Element[] = []
    this.animations.forEach((animation, index) => {
      const element = this.elements[index]!
      if (elements.has(element)) {
        animation.cancel()
      } else {
        animations.push(animation)
        kept.push(element)
      }
    })
    this.animations = animations
    this.elements = kept
    this.animated = new Set(kept)
    this.taken = true
  }

  finished(): Promise<void> {
    return Promise.all(this.animations.map(animation => animation.finished.then(() => undefined, () => undefined))).then(() => undefined)
  }
}

/** The host from the page's own window, or null outside a browser. */
function browserHost(): InteractionHost | null {
  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof window.matchMedia !== 'function') return null
  return {
    document,
    window,
    matchMedia: query => window.matchMedia(query),
    ...(typeof IntersectionObserver === 'function' ? { IntersectionObserver } : {}),
    requestAnimationFrame: callback => window.requestAnimationFrame(callback),
    cancelAnimationFrame: handle => window.cancelAnimationFrame(handle),
    onError: error => typeof reportError === 'function' ? reportError(error) : console.error(error)
  }
}

const INERT: InteractionsRuntime = { play: async () => undefined, stop: () => undefined }

/**
 * Starts the page's interactions (`input`: the parsed JSON `page.ts` wrote). Outside a browser, when the JSON can't
 * be read, and when starting fails part way (both reported through `onError`, the latter with every listener and
 * observer bound so far removed), it gives a runtime that does nothing.
 */
export function startInteractions(input: unknown, given: Partial<InteractionHost> = {}): InteractionsRuntime {
  const fallback = browserHost()
  const report = given.onError ?? fallback?.onError ?? ((error: unknown) => console.error(error))
  if (!fallback && !(given.document && given.window && given.matchMedia && given.requestAnimationFrame && given.cancelAnimationFrame)) return INERT
  const host = { ...fallback, onError: report, ...given } as InteractionHost
  let page: PageInteractions
  try {
    page = readPageInteractions(input)
  } catch (error) {
    report(error)
    return INERT
  }

  const cleanups: (() => void)[] = []
  const listen = (target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>, type: string, listener: (event: Event) => void, options?: AddEventListenerOptions) => {
    target.addEventListener(type, listener, options)
    cleanups.push(() => target.removeEventListener(type, listener))
  }
  const items: Prepared[] = []
  const inScope = (item: Prepared) => !item.scope || item.scope.matches()
  const cancelRuns = (item: Prepared) => {
    for (const run of item.runs.values()) run.cancel()
    item.runs.clear()
  }
  const runOf = (item: Prepared, from: Element | null) => {
    let run = item.runs.get(from)
    if (!run) {
      // The runs of elements gone from the page (an island that rendered again) go once nothing they animate is left.
      for (const [key, other] of item.runs) {
        if (key && !key.isConnected && ![...other.animated].some(element => element.isConnected)) {
          other.cancel()
          item.runs.delete(key)
        }
      }
      item.runs.set(from, run = new Run(host, item, from))
    }
    return run
  }
  const triggers = (item: Prepared, node: string) => Array.from(host.document.querySelectorAll(nodeSelector(item.page.tree, node)))

  const scrolled: { item: Prepared, element: Element | null }[] = []
  /** What else looks again when the page scrolls: `inView` elements partly in view. */
  const onScrollChecks: (() => void)[] = []
  const updateScroll = () => {
    for (const { item, element } of scrolled) {
      const trigger = item.page.trigger
      if (trigger.on !== 'scrollProgress' || !inScope(item)) continue
      let progress: number
      if (element) {
        const box = element.getBoundingClientRect()
        const height = host.window.innerHeight
        progress = height + box.height > 0 ? (height - box.top) / (height + box.height) : 0
      } else {
        const range = host.document.documentElement.scrollHeight - host.window.innerHeight
        progress = range > 0 ? host.window.scrollY / range : 0
      }
      const fraction = Math.min(1, Math.max(0, (progress - trigger.start) / (trigger.end - trigger.start)))
      runOf(item, element).seek(fraction)
    }
    for (const check of onScrollChecks) check()
  }
  let frame: number | null = null
  const onScroll = () => {
    if (frame === null) {
      frame = host.requestAnimationFrame(() => {
        frame = null
        updateScroll()
      })
    }
  }

  const bind = (item: Prepared) => {
    const trigger = item.page.trigger
    let observer: IntersectionObserverLike | null = null
    let observed: Element[] = []
    switch (trigger.on) {
      case 'load':
        if (inScope(item)) runOf(item, null).forward()
        break
      case 'action':
        break
      case 'hover':
        for (const element of triggers(item, trigger.node)) {
          let pointer = false
          let focus = false
          let active = false
          const update = () => {
            const inside = pointer || focus
            if (inside === active) return
            active = inside
            if (!inScope(item)) return
            if (inside) runOf(item, element).forward()
            else runOf(item, element).backward()
          }
          listen(element, 'pointerenter', () => {
            pointer = true
            update()
          })
          listen(element, 'pointerleave', () => {
            pointer = false
            update()
          })
          listen(element, 'focusin', () => {
            focus = true
            update()
          })
          listen(element, 'focusout', (event) => {
            const next = (event as FocusEvent).relatedTarget
            if (next instanceof Object && element.contains(next as Node)) return
            focus = false
            update()
          })
        }
        break
      case 'click':
        for (const element of triggers(item, trigger.node)) {
          if (!takesClicks(element)) {
            host.onError(new InteractionError('not-interactive', `Interaction ${item.page.id}: a click only plays on a button, a link, a summary or a button-like input, not on <${element.tagName.toLowerCase()}>`))
            continue
          }
          // A browser clicks buttons, links and summaries from the keyboard too, so `click` is all it takes.
          listen(element, 'click', () => {
            if (!inScope(item)) return
            if (trigger.toggle) runOf(item, element).toggle()
            else runOf(item, element).restart()
          })
        }
        break
      case 'inView': {
        const Observer = host.IntersectionObserver
        if (!Observer) break
        const { threshold, once } = trigger
        /** The elements partly in view: the scroll looks at them again until enough of them is. */
        const near = new Set<Element>()
        // Enough is `threshold` of the element, or of the screen when the element is taller than the screen, whose
        // share of it can never reach a high threshold: a tall section still shows.
        const enough = (visible: number, height: number, ratio: number, screen: number) =>
          ratio >= threshold || visible >= threshold * Math.min(height, screen)
        const judge = (element: Element, intersecting: boolean, isEnough: boolean) => {
          if (!inScope(item)) return
          const run = runOf(item, element)
          if (intersecting && isEnough) {
            if (!run.shown) {
              run.shown = true
              run.forward()
            }
            if (once) {
              current.unobserve(element)
              near.delete(element)
            }
          } else if (!run.built) {
            // Before it is first seen, it shows its first keyframe, so an entrance doesn't flash in first.
            run.build(true)
          } else if (!once && run.shown) {
            run.shown = false
            run.backward()
          }
        }
        const current = observer = new Observer((entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) near.add(entry.target)
            else near.delete(entry.target)
            const screen = entry.rootBounds?.height ?? host.window.innerHeight
            judge(entry.target, entry.isIntersecting, enough(entry.intersectionRect.height, entry.boundingClientRect.height, entry.intersectionRatio, screen))
          }
        }, { threshold: threshold > 0 ? [0, threshold] : [0] })
        onScrollChecks.push(() => {
          const screen = host.window.innerHeight
          for (const element of [...near]) {
            const box = element.getBoundingClientRect()
            if (box.height <= 0) {
              // An element with no height has no part to see: as the observer does, it is wholly in view while its
              // top is on the screen (edges included), and not at all otherwise.
              const inside = box.top >= 0 && box.top <= screen
              judge(element, inside, inside)
              continue
            }
            const visible = Math.max(0, Math.min(box.top + box.height, screen) - Math.max(box.top, 0))
            judge(element, visible > 0, enough(visible, box.height, visible / box.height, screen))
          }
        })
        observed = triggers(item, trigger.node)
        for (const element of observed) current.observe(element)
        cleanups.push(() => current.disconnect())
        break
      }
      case 'scrollProgress':
        if (trigger.node === undefined) scrolled.push({ item, element: null })
        else for (const element of triggers(item, trigger.node)) scrolled.push({ item, element })
        break
    }
    if (item.scope) {
      const onChange = () => {
        if (!inScope(item)) {
          cancelRuns(item)
          return
        }
        if (observer) {
          // Observing again reports where each element is now, which prepares or plays it.
          for (const element of observed) {
            observer.unobserve(element)
            observer.observe(element)
          }
        }
        if (trigger.on === 'scrollProgress') updateScroll()
      }
      for (const list of item.scope.lists) listen(list as unknown as EventTarget, 'change', onChange)
    }
  }

  let stopped = false
  const stop = () => {
    if (stopped) return
    stopped = true
    if (frame !== null) host.cancelAnimationFrame(frame)
    frame = null
    for (const cleanup of cleanups.splice(0)) cleanup()
    for (const item of items) cancelRuns(item)
  }

  try {
    for (const interaction of page.interactions) {
      items.push({ page: interaction, total: totalTime(interaction.steps), scope: interaction.bands ? scopeOf(host, interaction.bands) : null, runs: new Map() })
    }
    for (const item of items) bind(item)
    if (scrolled.length || onScrollChecks.length) {
      listen(host.window as unknown as EventTarget, 'scroll', onScroll, { passive: true })
      listen(host.window as unknown as EventTarget, 'resize', onScroll, { passive: true })
      updateScroll()
    }
  } catch (error) {
    // Nothing is left half bound without a runtime to stop it.
    stop()
    report(new InteractionError('start', `Interactions could not start (${error instanceof Error ? error.name : 'error'}); nothing was left bound`, error))
    return INERT
  }

  return {
    play(id, options = {}) {
      if (stopped) return Promise.resolve()
      const found = items.filter(item => item.page.id === id && (options.tree === undefined || item.page.tree === options.tree))
      if (!found.length) return Promise.reject(new InteractionError('unknown', `The page has no interaction ${id}`))
      if (found.length > 1) return Promise.reject(new InteractionError('ambiguous', `Several trees on the page have an interaction ${id}: say which tree`))
      const item = found[0]!
      if (!PLAYABLE_TRIGGERS.includes(item.page.trigger.on)) {
        return Promise.reject(new InteractionError('not-playable', `Interaction ${id} starts on ${item.page.trigger.on}; playInteraction plays only action interactions`))
      }
      if (!inScope(item)) return Promise.resolve()
      const run = runOf(item, options.from ?? null)
      run.restart()
      return run.finished()
    },
    stop
  }
}

/**
 * Starts the interactions of the page in the browser, from `<script type="application/json" id="shade-interactions">`.
 * A page without that script has no interactions, and a renderer doesn't load this runtime on it at all.
 */
export function startPageInteractions(given: Partial<InteractionHost> = {}): InteractionsRuntime {
  if (typeof document === 'undefined') return INERT
  const script = document.getElementById(PAGE_INTERACTIONS_ID)
  if (!script) return INERT
  let input: unknown
  try {
    input = JSON.parse(script.textContent ?? '')
  } catch (error) {
    ;(given.onError ?? browserHost()?.onError ?? console.error)(new InteractionError('format', `Interactions: not JSON (${String(error)})`))
    return INERT
  }
  return startInteractions(input, given)
}

export interface BootOptions {
  /** The page's interactions as data; default: read from the page's JSON script (`startPageInteractions`). */
  interactions?: unknown
  /** Settles once the page's islands show their first views, so those are the elements animated; default: now. */
  islandsReady?: Promise<unknown>
}

/**
 * A page's interactions running in the browser, the same with every framework (review rendering 4): started once the
 * islands are mounted, playing what an island's `playInteraction` asks for (the `shade:interaction` event, with its tree
 * and the element whose action ran), and started again, once per frame, when an island replaces an element it
 * animates. Returns what stops it all. Astro's `ShadeInteractions` and the other frameworks' `ShadeTree` call it.
 */
export function bootPageInteractions(options: BootOptions = {}): () => void {
  if (typeof document === 'undefined') return () => undefined
  let runtime: InteractionsRuntime | null = null
  let restart = 0
  let stopped = false
  const start = () => {
    runtime?.stop()
    runtime = options.interactions === undefined ? startPageInteractions() : startInteractions(options.interactions)
  }

  // An island's `playInteraction`: its tree's interaction, from the element whose action ran. The runtime reports
  // what it can't play.
  const play = (event: Event) => {
    const detail = (event as CustomEvent<{ interaction?: unknown, tree?: unknown, from?: unknown }>).detail
    if (typeof detail?.interaction !== 'string') return
    void runtime?.play(detail.interaction, {
      ...(typeof detail.tree === 'string' ? { tree: detail.tree } : {}),
      ...(detail.from instanceof Element ? { from: detail.from } : {})
    }).catch(() => {})
  }
  document.addEventListener('shade:interaction', play)

  // An island that replaced an animated element: the runtime starts again on the new one, once per frame.
  const replacedAnimated = (records: MutationRecord[]) => records.some(record => [...record.removedNodes].some(node =>
    node instanceof Element && (node.hasAttribute(INTERACTION_ATTRIBUTE) || node.querySelector(`[${INTERACTION_ATTRIBUTE}]`) !== null)))
  const observer = new MutationObserver((records) => {
    if (!replacedAnimated(records) || restart) return
    restart = requestAnimationFrame(() => {
      restart = 0
      start()
    })
  })
  observer.observe(document.body, { childList: true, subtree: true })

  void (options.islandsReady ?? Promise.resolve()).then(() => requestAnimationFrame(() => {
    if (!stopped) start()
  }))
  return () => {
    stopped = true
    document.removeEventListener('shade:interaction', play)
    observer.disconnect()
    if (restart) cancelAnimationFrame(restart)
    runtime?.stop()
    runtime = null
  }
}

export { hasPageInteractions } from './present'
