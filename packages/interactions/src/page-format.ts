/*
 * The page's interactions as JSON (decision 0015): the constants, the types, the strict reader (`readPageInteractions`)
 * and the arithmetic the runtime (runtime.ts) and the server-side modules share. This file imports nothing, so the
 * runtime stays free of outside imports and a renderer can bundle it on its own. Nothing here touches the DOM.
 */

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
/**
 * What may repeat forever (`iterations: 'infinite'`): hover (it ends when the pointer or focus leaves) and what starts
 * by itself, on a page with a pause control (`shade:pause-motion`, WCAG 2.2.2). Never under reduced motion.
 */
export const ENDLESS_TRIGGERS: readonly TriggerName[] = ['hover', ...SELF_STARTED_TRIGGERS]
/** The pause control's element, which a page with endless self-started motion has. */
export const PAUSE_MOTION_TAG = 'shade-pause-motion'
/** Where the pause control keeps the visitor's choice (`paused`), and the event on `document` it sends (`detail: { paused }`): `@shadestack/render`'s. */
export const MOTION_STORAGE_KEY = 'shade-motion'
export const MOTION_EVENT = 'shade:motion'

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
  /** 1–10, or `infinite` (`ENDLESS_TRIGGERS` only). */
  iterations: number | 'infinite'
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
    | 'no-pause-control' // endless self-started motion on a page without a pause control
    | 'start' // starting the interactions failed part way; nothing was left bound

export class InteractionError extends Error {
  override readonly name = 'InteractionError'
  readonly code: InteractionErrorCode
  constructor(code: InteractionErrorCode, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause })
    this.code = code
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
    iterations: step.iterations === 'infinite' ? 'infinite' : number(step.iterations, `${path}.iterations`, 1, RANGES.iterations, true),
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
    if (total === Infinity) {
      if (!ENDLESS_TRIGGERS.includes(out.trigger.on)) fail(`${path}.steps`, `only ${ENDLESS_TRIGGERS.join(', ')} repeat forever`)
      if (totalTime(out.steps.filter(step => step.iterations !== 'infinite')) > RANGES.time) fail(`${path}.steps`, `a timeline lasts at most ${RANGES.time} ms`)
      return out
    }
    if (total > RANGES.time) fail(`${path}.steps`, `a timeline lasts at most ${RANGES.time} ms`)
    if (SELF_STARTED_TRIGGERS.includes(out.trigger.on) && total > MAX_SELF_STARTED_MS) fail(`${path}.steps`, `what starts by itself lasts at most ${MAX_SELF_STARTED_MS} ms`)
    return out
  })
  return { version: PAGE_VERSION, interactions }
}

/** A step's repeats as a number: `Infinity` for `infinite`. */
export const repeats = (step: Pick<PageStep, 'iterations'>): number => step.iterations === 'infinite' ? Infinity : step.iterations

/** How long a timeline runs, in milliseconds: until its last step ends (`Infinity` when one repeats forever). */
export function totalTime(steps: readonly Pick<PageStep, 'at' | 'delay' | 'duration' | 'iterations'>[]): number {
  return steps.reduce((most, step) => Math.max(most, step.at + step.delay + step.duration * repeats(step)), 0)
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

/** The input types a click reaches from the keyboard, as it does on buttons, links and summaries (the runtime's `takesClicks` and `validateInteractions` both read it). */
export const CLICKABLE_INPUTS: ReadonlySet<string> = new Set(['button', 'submit', 'reset', 'checkbox', 'radio'])
