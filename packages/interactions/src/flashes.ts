import { milliseconds, type Interaction, type InteractionKeyframe, type Timing } from './model'
import { computedOffsets, type Direction, type Easing } from './runtime'

/*
 * No flashing (WCAG 2.3.1, decision 0064): an interaction may not make anything flash more than three times in any
 * second. A flash is a pair of opposing changes of what a visitor sees as light and dark, which an interaction makes
 * through `opacity`, `color` or `backgroundColor`. Movement (translate, scale, rotate, blur) isn't counted here; a
 * repeat that moves fast is held back by `MIN_REPEAT_MS`.
 *
 * Worked out per element node and per property, from the keyframes as the browser plays them:
 * - **A change** is a stretch where the value only rises or only falls (an opacity), or moves from one colour to
 *   another. Keyframes that keep going the same way are one change, however many there are; a value that turns back
 *   starts a new one. A jump counts too: two keyframes at one offset, a repeat starting over (`normal` direction), and
 *   the element's own value giving way to the first keyframe when the interaction starts.
 * - **When** each change starts: the step's start (`at` plus `delay`), the iteration, and the point of the iteration
 *   at which the keyframe is reached, through the easing, which can turn back by itself (the `-back` easings overshoot,
 *   and so add changes). Keyframes without an offset are spread evenly, as CSS does.
 * - **Every step** animating a node adds its changes, even where a later step's animation would cover an earlier
 *   one's, so counting never depends on how the browser stacks them.
 * - **Too many**: eight changes (four flashes) starting within less than a second. An interaction that follows the
 *   scroll has no time of its own (a visitor can scroll through it in an instant), so there eight changes at all are
 *   too many.
 */

/** The most flashes an interaction may make in any one second (WCAG 2.3.1). */
export const MAX_FLASHES = 3
/** The window the flashes are counted in, in milliseconds. */
export const FLASH_WINDOW_MS = 1000
/** Changes that make more than `MAX_FLASHES` flashes: a flash is two of them. */
const TOO_MANY_CHANGES = 2 * (MAX_FLASHES + 1)

/** The control points of each easing (`EASINGS` writes them as CSS), to know when keyframes are reached. */
export const EASING_CURVES: Record<Easing, readonly [number, number, number, number]> = {
  'linear': [0, 0, 1, 1],
  'ease': [0.25, 0.1, 0.25, 1],
  'ease-in': [0.42, 0, 1, 1],
  'ease-out': [0, 0, 0.58, 1],
  'ease-in-out': [0.42, 0, 0.58, 1],
  'ease-in-cubic': [0.32, 0, 0.67, 0],
  'ease-out-cubic': [0.33, 1, 0.68, 1],
  'ease-in-out-cubic': [0.65, 0, 0.35, 1],
  'ease-in-back': [0.36, 0, 0.66, -0.56],
  'ease-out-back': [0.34, 1.56, 0.64, 1]
}

export const FLASH_PROPERTIES = ['opacity', 'color', 'backgroundColor'] as const
export type FlashProperty = typeof FLASH_PROPERTIES[number]

/** One step as the flash count reads it: times in milliseconds, defaults filled in. */
export interface FlashStep {
  targets: readonly string[]
  /** When it starts in the timeline: `at` plus `delay`. */
  start: number
  duration: number
  iterations: number
  direction: Direction
  easing: Easing
  keyframes: readonly InteractionKeyframe[]
}

/** An interaction's steps (one for plain keyframes) as the flash count reads them. */
export function flashSteps(interaction: Pick<Interaction, 'targets' | 'animation'>): FlashStep[] {
  const step = (targets: readonly string[], at: number, keyframes: readonly InteractionKeyframe[], timing: Timing): FlashStep => ({
    targets,
    start: at + (timing.delay ? milliseconds(timing.delay) : 0),
    duration: milliseconds(timing.duration),
    iterations: timing.iterations ?? 1,
    direction: timing.direction ?? 'normal',
    easing: timing.easing ?? 'ease',
    keyframes
  })
  const animation = interaction.animation
  return animation.kind === 'keyframes'
    ? [step(interaction.targets, 0, animation.keyframes, animation.timing)]
    : animation.steps.map(item => step(item.targets ?? interaction.targets, item.at ? milliseconds(item.at) : 0, item.keyframes, item.timing))
}

/** A value: an opacity, a colour variable's name, or null for the element's own value, which isn't known here. */
type Value = number | string | null

interface Frame {
  offset: number
  value: Value
}

function valueOf(frame: InteractionKeyframe, property: FlashProperty): Value | undefined {
  switch (property) {
    case 'opacity':
      return frame.opacity?.value
    case 'color':
      return frame.color?.name
    case 'backgroundColor':
      return frame.backgroundColor?.name
  }
}

/**
 * The keyframes of one property, as the browser takes them: the ones that set it, at their computed offsets, with
 * the element's own value at 0 and 1 where none sets it there. Null when no keyframe sets it.
 */
function propertyFrames(keyframes: readonly InteractionKeyframe[], property: FlashProperty): Frame[] | null {
  const offsets = computedOffsets(keyframes)
  const frames: Frame[] = []
  keyframes.forEach((frame, index) => {
    const value = valueOf(frame, property)
    if (value !== undefined) frames.push({ offset: offsets[index]!, value })
  })
  if (!frames.length) return null
  if (frames[0]!.offset > 0) frames.unshift({ offset: 0, value: null })
  if (frames.at(-1)!.offset < 1) frames.push({ offset: 1, value: null })
  return frames
}

const bezier = (a: number, b: number, s: number) => 3 * a * (1 - s) * (1 - s) * s + 3 * b * (1 - s) * s * s + s * s * s

/** Where a curve's progress turns (the `-back` easings), as points 0–1 along the curve. */
function turningPoints(a: number, b: number): number[] {
  // The derivative of bezier(a, b, s) is A s² + B s + C.
  const A = 3 * (3 * a - 3 * b + 1)
  const B = 6 * (b - 2 * a)
  const C = 3 * a
  const roots: number[] = []
  if (Math.abs(A) < 1e-12) {
    if (Math.abs(B) > 1e-12) roots.push(-C / B)
  } else {
    const discriminant = B * B - 4 * A * C
    if (discriminant >= 0) {
      const root = Math.sqrt(discriminant)
      roots.push((-B - root) / (2 * A), (-B + root) / (2 * A))
    }
  }
  return roots.filter(s => s > 1e-7 && s < 1 - 1e-7).sort((x, y) => x - y)
}

/** The point along `y` (monotone between `from` and `to`) where it reaches `target`. */
function solve(y: (s: number) => number, target: number, from: number, to: number): number {
  let low = from
  let high = to
  const rising = y(to) >= y(from)
  for (let round = 0; round < 60; round++) {
    const middle = (low + high) / 2
    if ((y(middle) < target) === rising) low = middle
    else high = middle
  }
  return (low + high) / 2
}

/** An opacity at `progress`, on the line through two keyframes at different offsets (extended past them, as the browser does). */
const along = (a: number, b: number, from: number, to: number, progress: number): number => a + (b - a) * (progress - from) / (to - from)

/** A change between two values, read the way the progress runs: `+`, `-`, a named one, or null for none. */
function changeOf(from: Value, to: Value, name: string): string | null {
  if (typeof from === 'number' && typeof to === 'number') return to > from ? '+' : to < from ? '-' : null
  return from === to ? null : name
}

/** The changes while the progress runs from `from` to `to` (one way), each with the progress it starts at. */
function changesBetween(frames: readonly Frame[], from: number, to: number): { at: number, change: string }[] {
  const up = to > from
  const low = Math.min(from, to)
  const high = Math.max(from, to)
  const out: { start: number, end: number, change: string | null }[] = []
  const last = frames.length - 1
  const piece = (a: Frame, b: Frame, start: number, end: number, name: string) => {
    let change: string | null
    if (typeof a.value === 'number' && typeof b.value === 'number') {
      const atStart = along(a.value, b.value, a.offset, b.offset, start)
      const atEnd = along(a.value, b.value, a.offset, b.offset, end)
      change = up ? changeOf(atStart, atEnd, '') : changeOf(atEnd, atStart, '')
    } else {
      // A colour, or the element's own value: any stretch between two different ones changes it.
      change = changeOf(a.value, b.value, `${name}${up ? '>' : '<'}`)
    }
    out.push({ start, end, change })
  }
  // Past the first keyframe (an easing that starts by going back): along the first two, unless they stand together.
  if (low < frames[0]!.offset && frames[1]!.offset > frames[0]!.offset) piece(frames[0]!, frames[1]!, low, Math.min(high, frames[0]!.offset), 'before')
  for (let index = 0; index < last; index++) {
    const a = frames[index]!
    const b = frames[index + 1]!
    if (b.offset === a.offset) {
      // Two keyframes at one offset: a jump, when the progress crosses it.
      if (a.offset >= low && a.offset <= high) out.push({ start: a.offset, end: a.offset, change: changeOf(up ? a.value : b.value, up ? b.value : a.value, `jump${index}`) })
      continue
    }
    const start = Math.max(low, a.offset)
    const end = Math.min(high, b.offset)
    if (end > start) piece(a, b, start, end, `part${index}`)
  }
  if (high > frames[last]!.offset && frames[last]!.offset > frames[last - 1]!.offset) piece(frames[last - 1]!, frames[last]!, Math.max(low, frames[last]!.offset), high, 'after')
  if (!up) out.reverse()
  return out.flatMap(item => item.change === null ? [] : [{ at: up ? item.start : item.end, change: item.change }])
}

/** The changes of one step's property, in time order, those that keep going one way joined. */
function stepChanges(step: FlashStep, frames: readonly Frame[]): number[] {
  const changes: { time: number, change: string }[] = []
  const first = frames.filter(frame => frame.offset === 0).at(-1)!.value
  const last = frames.at(-1)!.value
  if (step.duration === 0) {
    changes.push({ time: step.start, change: 'at once' })
  } else {
    const [x1, y1, x2, y2] = EASING_CURVES[step.easing]
    const progress = (s: number) => bezier(y1, y2, s)
    const bounds = [0, ...turningPoints(y1, y2), 1]
    const iteration = (backwards: boolean) => {
      const out: { u: number, change: string }[] = []
      const pieces = bounds.slice(1).map((end, index) => [bounds[index]!, end] as const)
      for (const [a, b] of backwards ? pieces.reverse() : pieces) {
        const [from, to] = backwards ? [b, a] : [a, b]
        const p0 = progress(from)
        const p1 = progress(to)
        if (p0 === p1) continue
        for (const { at, change } of changesBetween(frames, p0, p1)) {
          const s = at === p0 ? from : solve(progress, at, from, to)
          const x = bezier(x1, x2, s)
          out.push({ u: backwards ? 1 - x : x, change })
        }
      }
      return out
    }
    const forwards = iteration(false)
    const backwards = step.direction === 'alternate' ? iteration(true) : []
    const wrap = changeOf(last, first, 'again')
    for (let index = 0; index < step.iterations; index++) {
      const base = step.start + index * step.duration
      if (index > 0 && step.direction === 'normal' && wrap) changes.push({ time: base, change: wrap })
      for (const { u, change } of step.direction === 'alternate' && index % 2 === 1 ? backwards : forwards) changes.push({ time: base + u * step.duration, change })
    }
  }
  const joined: { time: number, change: string }[] = []
  for (const item of changes) {
    if (joined.at(-1)?.change === item.change) continue
    joined.push(item)
  }
  return joined.map(item => item.time)
}

/**
 * The first node and property of these steps that flash more than `MAX_FLASHES` times in a second (`window`: the
 * span eight changes must not start within; `Infinity` for an interaction that follows the scroll), or null.
 */
export function flashing(steps: readonly FlashStep[], window: number = FLASH_WINDOW_MS): { node: string, property: FlashProperty } | null {
  for (const property of FLASH_PROPERTIES) {
    const byNode = new Map<string, number[]>()
    const starts = new Set<string>()
    for (const step of steps) {
      const frames = propertyFrames(step.keyframes, property)
      if (!frames) continue
      const times = stepChanges(step, frames)
      // The element's own value gives way to the first keyframe when the interaction starts (it is filled backwards).
      const startsWithOwn = frames.filter(frame => frame.offset === 0).at(-1)!.value === null
      for (const node of step.targets) {
        let list = byNode.get(node)
        if (!list) byNode.set(node, list = [])
        list.push(...times)
        if (!startsWithOwn && !starts.has(node)) {
          // Once per node: every step's first keyframe shows from the start, as one change.
          starts.add(node)
          list.push(0)
        }
      }
    }
    for (const [node, times] of byNode) {
      times.sort((a, b) => a - b)
      for (let index = 0; index + TOO_MANY_CHANGES - 1 < times.length; index++) {
        if (times[index + TOO_MANY_CHANGES - 1]! - times[index]! < window) return { node, property }
      }
    }
  }
  return null
}
