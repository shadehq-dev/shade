/*
 * The interactions runtime (decision 0064): one small script, in plain TypeScript on the Web Animations API, that a
 * renderer (B4) loads only on pages with interactions. It reads the page's interactions as JSON (`page.ts` writes
 * them; no code is generated), binds their triggers to the elements a renderer marked with
 * `data-shade-interaction="<tree id>:<node id>"` and plays their keyframes and timelines.
 *
 * - **Triggers**: `load` (when the runtime starts), `hover` (pointer over, or focus inside, so the keyboard gets it
 *   too; leaving plays it back), `click` (only on elements that are already interactive, which browsers also click
 *   from the keyboard; the runtime never makes a `div` clickable, adds a `tabindex` or a role), `inView` (from a
 *   threshold of the element in view), `scrollProgress` (the page's scroll, or an element's way through the viewport,
 *   between a start and an end) and `action` (only `play(id)`, for an island's `playInteraction`).
 * - **Targets** are found from the element that triggered: the nearest ones (the same card in a loop, the same
 *   instance of a component), else every one on the page.
 * - **Reduced motion** (`prefers-reduced-motion: reduce`), read every time something plays: `opacity` drops movement
 *   (translate, scale, rotate, blur) and keeps opacity and colours, `end` shows the end at once, `skip` plays nothing.
 * - **Breakpoints**: an interaction scoped to some widths plays only there, and stops (its animations cancelled, the
 *   element back to its styles) when the page leaves them.
 * - `stop()` removes every listener and observer and cancels every animation.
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
/** What an interaction does under `prefers-reduced-motion: reduce`. There is no choice that ignores it. */
export const REDUCED_MOTION = ['opacity', 'end', 'skip'] as const
export type ReducedMotion = typeof REDUCED_MOTION[number]
export const TRIGGERS = ['load', 'hover', 'click', 'inView', 'scrollProgress', 'action'] as const
export type TriggerName = typeof TRIGGERS[number]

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

/** A range of viewport widths in CSS pixels, both ends included. */
export interface WidthBand {
  min?: number
  max?: number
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
    | 'not-playable' // play(id) of an interaction that follows the scroll
    | 'not-interactive' // a click trigger on an element that isn't a button, link, summary or such

export class InteractionError extends Error {
  override readonly name = 'InteractionError'
  constructor(readonly code: InteractionErrorCode, message: string) {
    super(message)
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
    keyframes: list(step.keyframes, `${path}.keyframes`, 1, PAGE_LIMITS.keyframes).map((frame, index) => readKeyframe(frame, `${path}.keyframes.${index}`))
  }
}

function readBand(value: unknown, path: string): WidthBand {
  const band = record(value, path, ['min', 'max'])
  const out: WidthBand = {}
  const min = optional(band.min, v => number(v, `${path}.min`, 0, 100_000, true))
  const max = optional(band.max, v => number(v, `${path}.max`, 0, 100_000, true))
  if (min !== undefined) out.min = min
  if (max !== undefined) out.max = max
  if (min !== undefined && max !== undefined && max < min) fail(path, 'the widest width comes after the narrowest')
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
    if (totalTime(out.steps) > RANGES.time) fail(`${path}.steps`, `a timeline lasts at most ${RANGES.time} ms`)
    return out
  })
  return { version: PAGE_VERSION, interactions }
}

/** How long a timeline runs, in milliseconds: until its last step ends. */
export function totalTime(steps: readonly Pick<PageStep, 'at' | 'delay' | 'duration' | 'iterations'>[]): number {
  return steps.reduce((most, step) => Math.max(most, step.at + step.delay + step.duration * step.iterations), 0)
}

/** The media query of some width bands: `(min-width: 768px) and (max-width: 991px), (max-width: 767px)`. */
export function bandsQuery(bands: readonly WidthBand[]): string {
  return bands.map((band) => {
    const parts = [band.min !== undefined ? `(min-width: ${band.min}px)` : '', band.max !== undefined ? `(max-width: ${band.max}px)` : ''].filter(Boolean)
    return parts.length ? parts.join(' and ') : 'all'
  }).join(', ')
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
   * Plays an interaction from its start (an island's `playInteraction`). Throws an `InteractionError` when the page
   * has no such interaction, when two trees have it and `tree` isn't given, or when it follows the scroll. Resolves
   * when it has finished (at once when reduced motion or its breakpoints skip it).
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

interface Prepared {
  page: PageInteraction
  total: number
  /** Its breakpoints' media query list; null when it plays at every width. */
  media: MediaQueryListLike | null
  /** Its animations per element that triggered it (null: the page). */
  runs: Map<Element | null, Run>
}

/** The animations of one interaction from one element, kept together so they play, reverse and seek as one. */
class Run {
  animations: Animation[] = []
  built = false
  private forwardNext = true

  constructor(private readonly host: InteractionHost, private readonly item: Prepared, private readonly from: Element | null) {}

  /** The elements of a target node nearest to the element that triggered, else every one on the page. */
  private elements(node: string): Element[] {
    const selector = nodeSelector(this.item.page.tree, node)
    const wanted = nodeKey(this.item.page.tree, node)
    for (let scope = this.from; scope; scope = scope.parentElement) {
      if (scope.getAttribute(INTERACTION_ATTRIBUTE) === wanted) return [scope]
      const found = Array.from(scope.querySelectorAll(selector))
      if (found.length) return found
    }
    return Array.from(this.host.document.querySelectorAll(selector))
  }

  /** Creates the animations, paused or playing. False when there is nothing to animate (reduced motion's `skip`). */
  build(paused: boolean): boolean {
    this.cancel()
    this.built = true
    const reduced = this.host.matchMedia(REDUCED_QUERY).matches
    const mode = this.item.page.reducedMotion
    if (reduced && mode === 'skip') return false
    const movement = !reduced || mode === 'end'
    const atOnce = reduced && mode === 'end'
    for (const step of this.item.page.steps) {
      const frames = step.keyframes.map(frame => keyframe(frame, movement)).filter((frame): frame is Keyframe => frame !== null)
      if (!frames.length) continue
      const start = step.at + step.delay
      const timing: KeyframeAnimationOptions = atOnce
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
      for (const node of step.targets) {
        for (const element of this.elements(node)) {
          const animation = element.animate(frames, timing)
          if (paused) animation.pause()
          this.animations.push(animation)
        }
      }
    }
    return this.animations.length > 0
  }

  /** Plays towards the end from where it is. */
  forward(): void {
    if (!this.animations.length) {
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
    if (!this.built && !this.build(true)) return
    for (const animation of this.animations) animation.currentTime = fraction * this.item.total
  }

  cancel(): void {
    for (const animation of this.animations) animation.cancel()
    this.animations = []
    this.forwardNext = true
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
 * Starts the page's interactions (`input`: the parsed JSON `page.ts` wrote). Outside a browser, and when the JSON
 * can't be read (reported through `onError`), it gives a runtime that does nothing.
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
  const items: Prepared[] = page.interactions.map(interaction => ({
    page: interaction,
    total: totalTime(interaction.steps),
    media: interaction.bands ? host.matchMedia(bandsQuery(interaction.bands)) : null,
    runs: new Map()
  }))
  const inScope = (item: Prepared) => !item.media || item.media.matches
  const runOf = (item: Prepared, from: Element | null) => {
    let run = item.runs.get(from)
    if (!run) item.runs.set(from, run = new Run(host, item, from))
    return run
  }
  const triggers = (item: Prepared, node: string) => Array.from(host.document.querySelectorAll(nodeSelector(item.page.tree, node)))

  const scrolled: { item: Prepared, element: Element | null }[] = []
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

  for (const item of items) {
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
        const once = trigger.once
        const current = observer = new Observer((entries) => {
          for (const entry of entries) {
            if (!inScope(item)) continue
            const run = runOf(item, entry.target)
            if (entry.isIntersecting && entry.intersectionRatio >= trigger.threshold) {
              run.forward()
              if (once) current.unobserve(entry.target)
            } else if (!run.built) {
              // Before it is first seen, it shows its first keyframe, so an entrance doesn't flash in first.
              run.build(true)
            } else if (!once) {
              run.backward()
            }
          }
        }, { threshold: trigger.threshold })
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
    if (item.media) {
      const media = item.media
      listen(media as unknown as EventTarget, 'change', () => {
        if (!media.matches) {
          for (const run of item.runs.values()) run.cancel()
          item.runs.clear()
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
      })
    }
  }
  if (scrolled.length) {
    listen(host.window as unknown as EventTarget, 'scroll', onScroll, { passive: true })
    listen(host.window as unknown as EventTarget, 'resize', onScroll, { passive: true })
    updateScroll()
  }

  let stopped = false
  return {
    play(id, options = {}) {
      if (stopped) return Promise.resolve()
      const found = items.filter(item => item.page.id === id && (options.tree === undefined || item.page.tree === options.tree))
      if (!found.length) throw new InteractionError('unknown', `The page has no interaction ${id}`)
      if (found.length > 1) throw new InteractionError('ambiguous', `Several trees on the page have an interaction ${id}: say which tree`)
      const item = found[0]!
      if (item.page.trigger.on === 'scrollProgress') throw new InteractionError('not-playable', `Interaction ${id} follows the scroll; it can't be played`)
      if (!inScope(item)) return Promise.resolve()
      const run = runOf(item, options.from ?? null)
      run.restart()
      return run.finished()
    },
    stop() {
      if (stopped) return
      stopped = true
      if (frame !== null) host.cancelAnimationFrame(frame)
      for (const cleanup of cleanups.splice(0)) cleanup()
      for (const item of items) {
        for (const run of item.runs.values()) run.cancel()
        item.runs.clear()
      }
    }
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
