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
 * - **Endless** animations (`iterations: 'infinite'`) never play under reduced motion; a hover's ends when the pointer
 *   and focus leave, and a self-started one plays only on a page with a pause control (`shade-pause-motion`).
 *   `pause(true)` (the control's `shade:motion` event, or its choice kept from an earlier page) holds the endless ones
 *   and finishes the others; `pause(false)` lets the held ones go on.
 * - **Breakpoints**: an interaction scoped to some widths plays only there, and stops (its animations cancelled, the
 *   element back to its styles) when the page leaves them.
 * - `rebind()` binds what an island put on the page since the start and lets go of what it removed; the rest goes on as
 *   it is (an entrance that played stays where it ended, the pause holds).
 * - `stop()` removes every listener and observer and cancels every animation. What fails while starting is reported
 *   and leaves nothing bound; an animation the browser refuses is reported, never thrown from a listener.
 *
 * This file imports only page-format.ts, which imports nothing, so a renderer can bundle it on its own, and nothing
 * it reads becomes code: the JSON is checked again there (`readPageInteractions`), every string from a list or a
 * narrow pattern, every number finite and in range, and keyframes are built from those parts only.
 */

import {
  bandConditions, CLICKABLE_INPUTS, computedOffsets, EASINGS, INTERACTION_ATTRIBUTE, InteractionError, MOTION_EVENT, MOTION_STORAGE_KEY, PAGE_INTERACTIONS_ID, PAUSE_MOTION_TAG,
  PLAYABLE_TRIGGERS, readPageInteractions, repeats, SELF_STARTED_TRIGGERS, totalTime, type PageInteraction, type PageInteractions, type PageKeyframe, type PageStep, type WidthBand
} from './page-format.ts'

export * from './page-format.ts'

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
  /** Whether the visitor paused animations on an earlier page (default: the pause control's stored choice). */
  motionPaused?: () => boolean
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
  /** The pause control: `true` holds endless animations (and those to come) and finishes the others; `false` resumes. */
  pause: (paused: boolean) => void
  /**
   * Binds what an island put on the page since the runtime started (the triggers and targets of its next view) and
   * lets go of what it removed. The rest of the page goes on as it is: an entrance that played doesn't play again, and
   * the pause holds.
   */
  rebind: () => void
}

const REDUCED_QUERY = '(prefers-reduced-motion: reduce)'
const nodeKey = (tree: string, node: string) => `${tree}:${node}`
/** The selector of a node's elements. Tree and node ids are from `PAGE_NAME`, so nothing can close the quotes. */
const nodeSelector = (tree: string, node: string) => `[${INTERACTION_ATTRIBUTE}="${nodeKey(tree, node)}"]`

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

/** The visitor's pause, shared by every interaction, and the animations it holds. */
interface Motion {
  paused: boolean
  held: Set<Animation>
}

interface Prepared {
  page: PageInteraction
  total: number
  /** A step repeats forever. */
  endless: boolean
  motion: Motion
  /** Its breakpoints; null when it plays at every width. */
  scope: Scope | null
  /** Its animations per element that triggered it (null: the page). */
  runs: Map<Element | null, Run>
}

/** An animation a run is about to create. */
interface PlannedAnimation {
  element: Element
  frames: Keyframe[]
  timing: KeyframeAnimationOptions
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

  private readonly host: InteractionHost
  private readonly item: Prepared
  private readonly from: Element | null

  constructor(host: InteractionHost, item: Prepared, from: Element | null) {
    this.host = host
    this.item = item
    this.from = from
  }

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
    this.reduced = this.host.matchMedia(REDUCED_QUERY).matches
    // Under reduced motion nothing animates over time: what is kept goes straight to the end state.
    this.atOnce = this.reduced
    if (this.skipped()) return false
    const planned = this.plan(() => true)
    this.animated = new Set(planned.map(({ element }) => element))
    // Another run of this interaction on the same elements (repeated trigger elements whose targets are the page's
    // one title, a play from an element whose targets were the page's) gives those elements up, and keeps the rest
    // and its place: animations never pile up on an element, and two runs never take an element back and forth on
    // every scroll frame (only playing a run again, never seeking it, takes its elements back).
    for (const other of new Set(this.item.runs.values())) if (other !== this) other.giveUp(this.animated)
    return this.animate(planned, paused)
  }

  /**
   * Lets go of its elements gone from the page and animates, from their start, the elements of its targets that came
   * since it was built (an island that rendered again); the others go on where they are.
   */
  extend(): void {
    if (!this.built) return
    this.forget(element => !element.isConnected)
    if (this.skipped()) return
    const planned = this.plan(element => !this.animated.has(element))
    if (!planned.length) return
    const added = new Set(planned.map(({ element }) => element))
    for (const other of new Set(this.item.runs.values())) if (other !== this) other.giveUp(added)
    this.animated = new Set([...this.animated, ...added])
    this.animate(planned, false)
  }

  /** Reduced motion leaves nothing of it to animate. */
  private skipped(): boolean {
    return this.reduced && (this.item.page.reducedMotion === 'skip' || this.item.endless)
  }

  /** The animations to create, for the elements of its targets that `wanted` takes. */
  private plan(wanted: (element: Element) => boolean): PlannedAnimation[] {
    const movement = !this.reduced || this.item.page.reducedMotion === 'end'
    const planned: PlannedAnimation[] = []
    for (const step of this.item.page.steps) {
      const frames = stepFrames(step, movement)
      if (!frames.length) continue
      const start = step.at + step.delay
      const timing: KeyframeAnimationOptions = this.atOnce
        ? { duration: 0, iterations: repeats(step), direction: step.direction, fill: 'both' }
        : {
            duration: step.duration,
            delay: start,
            // Every animation of the run ends together, so playing them back keeps them in step.
            endDelay: this.item.endless ? 0 : this.item.total - start - step.duration * repeats(step),
            easing: EASINGS[step.easing],
            iterations: repeats(step),
            direction: step.direction,
            fill: 'both'
          }
      for (const node of step.targets) for (const element of this.find(node)) if (wanted(element)) planned.push({ element, frames, timing })
    }
    return planned
  }

  /**
   * Creates the planned animations, paused or playing; false when the browser refused one, which is reported, never
   * thrown (this runs in event listeners), and leaves the run with none.
   */
  private animate(planned: readonly PlannedAnimation[], paused: boolean): boolean {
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
    if (!paused) this.hold()
    return this.animations.length > 0
  }

  /** Holds an endless run while the visitor paused motion; true when it did. */
  hold(): boolean {
    const { endless, motion } = this.item
    if (!endless || !motion.paused) return false
    for (const animation of this.animations) {
      animation.pause()
      motion.held.add(animation)
    }
    return true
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
    if (this.hold()) return
    for (const animation of this.animations) {
      if (animation.playbackRate < 0) animation.reverse()
      else if (animation.playState === 'paused') animation.play()
    }
  }

  /** Plays back towards the start from where it is; an endless run stops instead (it has no end to play back from). */
  backward(): void {
    if (this.item.endless) {
      this.cancel()
      return
    }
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
    this.forget(element => elements.has(element))
    this.taken = true
  }

  /** Cancels its animations of the elements `which` picks, keeping the others as they are. */
  private forget(which: (element: Element) => boolean): void {
    const animations: Animation[] = []
    const kept: Element[] = []
    this.animations.forEach((animation, index) => {
      const element = this.elements[index]!
      if (which(element)) {
        animation.cancel()
      } else {
        animations.push(animation)
        kept.push(element)
      }
    })
    this.animations = animations
    this.elements = kept
    this.animated = new Set(kept)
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
    onError: error => typeof reportError === 'function' ? reportError(error) : console.error(error),
    motionPaused: () => {
      try {
        return localStorage.getItem(MOTION_STORAGE_KEY) === 'paused'
      } catch {
        return false
      }
    }
  }
}

const INERT: InteractionsRuntime = { play: async () => undefined, stop: () => undefined, pause: () => undefined, rebind: () => undefined }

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

  type Target = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>
  /** What removes each listener and observer, with what it listens to (`rebind` lets go of elements gone from the page). */
  const cleanups: { target?: Target, cleanup: () => void }[] = []
  const listen = (target: Target, type: string, listener: (event: Event) => void, options?: AddEventListenerOptions) => {
    target.addEventListener(type, listener, options)
    cleanups.push({ target, cleanup: () => target.removeEventListener(type, listener) })
  }
  /** `listen` for the host's media query lists, which only say when they change (never gone from the page). */
  const listenChange = (list: MediaQueryListLike, listener: () => void) => {
    list.addEventListener('change', listener)
    cleanups.push({ cleanup: () => list.removeEventListener('change', listener) })
  }
  /** `listen` for the host's window (never gone from the page). */
  const listenWindow = (type: 'scroll' | 'resize', listener: () => void, options?: AddEventListenerOptions) => {
    host.window.addEventListener(type, listener, options)
    cleanups.push({ cleanup: () => host.window.removeEventListener(type, listener) })
  }
  const gone = (target: Target | undefined) => target !== undefined && 'isConnected' in target && target.isConnected === false
  const items: Prepared[] = []
  const motion: Motion = { paused: host.motionPaused?.() === true, held: new Set() }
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

  /**
   * Binds an interaction's trigger, and gives what binds it again after an island rendered: the trigger elements and
   * the `load` targets it put on the page, letting go of those it removed.
   */
  const bind = (item: Prepared): (() => void) => {
    const trigger = item.page.trigger
    let observer: IntersectionObserverLike | null = null
    let observed: Element[] = []
    /** The trigger elements' node, and what binds one of its elements. */
    let node: string | undefined
    let each: ((element: Element) => void) | undefined
    const bound = new WeakSet<Element>()
    switch (trigger.on) {
      case 'load':
        if (inScope(item)) runOf(item, null).forward()
        break
      case 'action':
        break
      case 'hover':
        node = trigger.node
        each = (element) => {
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
        node = trigger.node
        each = (element) => {
          if (!takesClicks(element)) {
            host.onError(new InteractionError('not-interactive', `Interaction ${item.page.id}: a click only plays on a button, a link, a summary or a button-like input, not on <${element.tagName.toLowerCase()}>`))
            return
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
            if (!element.isConnected) {
              near.delete(element)
              continue
            }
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
        node = trigger.node
        each = (element) => {
          observed.push(element)
          current.observe(element)
        }
        cleanups.push({ cleanup: () => current.disconnect() })
        break
      }
      case 'scrollProgress':
        if (trigger.node === undefined) scrolled.push({ item, element: null })
        node = trigger.node
        each = element => scrolled.push({ item, element })
        break
    }
    const attach = () => {
      if (node === undefined || !each) return
      for (const element of triggers(item, node)) {
        if (bound.has(element)) continue
        bound.add(element)
        each(element)
      }
    }
    attach()
    if (item.scope || item.endless) {
      const onChange = () => {
        if (!inScope(item) || (item.endless && host.matchMedia(REDUCED_QUERY).matches)) {
          cancelRuns(item)
          return
        }
        if (item.endless && trigger.on === 'load') runOf(item, null).forward()
        if (observer) {
          // Observing again reports where each element is now, which prepares or plays it.
          for (const element of observed) {
            observer.unobserve(element)
            observer.observe(element)
          }
        }
        if (trigger.on === 'scrollProgress') updateScroll()
      }
      for (const list of item.scope?.lists ?? []) listenChange(list, onChange)
      // Reduced motion turned on stops an endless one; turned off starts it as its trigger says.
      if (item.endless) listenChange(host.matchMedia(REDUCED_QUERY), onChange)
    }
    return () => {
      if (trigger.on === 'load' && inScope(item)) item.runs.get(null)?.extend()
      observed = observed.filter((element) => {
        if (element.isConnected) return true
        observer?.unobserve(element)
        return false
      })
      for (let index = scrolled.length - 1; index >= 0; index--) {
        const { item: other, element } = scrolled[index]!
        if (other === item && element && !element.isConnected) scrolled.splice(index, 1)
      }
      attach()
    }
  }

  const rebinds: (() => void)[] = []
  let scrolling = false
  /** Follows the page's scroll once something looks at it, and looks at where everything is now. */
  const followScroll = () => {
    if (!scrolled.length && !onScrollChecks.length) return
    if (!scrolling) {
      scrolling = true
      listenWindow('scroll', onScroll, { passive: true })
      listenWindow('resize', onScroll, { passive: true })
    }
    updateScroll()
  }

  let stopped = false
  const stop = () => {
    if (stopped) return
    stopped = true
    if (frame !== null) host.cancelAnimationFrame(frame)
    frame = null
    for (const { cleanup } of cleanups.splice(0)) cleanup()
    for (const item of items) cancelRuns(item)
  }

  try {
    const pausable = host.document.querySelectorAll(PAUSE_MOTION_TAG).length > 0
    for (const interaction of page.interactions) {
      const total = totalTime(interaction.steps)
      const endless = total === Infinity
      if (endless && SELF_STARTED_TRIGGERS.includes(interaction.trigger.on) && !pausable) {
        report(new InteractionError('no-pause-control', `Interaction ${interaction.id} repeats forever by itself, and the page has no pause control: it doesn't play`))
        continue
      }
      items.push({ page: interaction, total, endless, motion, scope: interaction.bands ? scopeOf(host, interaction.bands) : null, runs: new Map() })
    }
    for (const item of items) rebinds.push(bind(item))
    followScroll()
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
    stop,
    rebind() {
      if (stopped) return
      for (let index = cleanups.length - 1; index >= 0; index--) {
        const { target, cleanup } = cleanups[index]!
        if (!gone(target)) continue
        cleanup()
        cleanups.splice(index, 1)
      }
      for (const rebind of rebinds) rebind()
      followScroll()
    },
    pause(paused) {
      if (stopped || paused === motion.paused) return
      motion.paused = paused
      if (!paused) {
        for (const animation of motion.held) if (animation.playState === 'paused') animation.play()
        motion.held.clear()
        return
      }
      for (const item of items) {
        for (const run of item.runs.values()) {
          if (run.hold()) continue
          for (const animation of run.animations) if (animation.playState === 'running') animation.finish()
        }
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

export interface BootOptions {
  /** The page's interactions as data; default: read from the page's JSON script (`startPageInteractions`). */
  interactions?: unknown
  /** Settles once the page's islands show their first views, so those are the elements animated; default: now. */
  islandsReady?: Promise<unknown>
}

/**
 * A page's interactions running in the browser, the same with every framework (review rendering 4): started once the
 * islands are mounted, playing what an island's `playInteraction` asks for (the `shade:interaction` event, with its tree
 * and the element whose action ran), and binding, once per frame, what an island put where marked elements were
 * (`rebind`), the rest of the page going on as it is. Returns what stops it all. Astro's `ShadeInteractions` and the
 * other frameworks' `ShadeTree` call it.
 */
export function bootPageInteractions(options: BootOptions = {}): () => void {
  if (typeof document === 'undefined') return () => undefined
  let runtime: InteractionsRuntime | null = null
  let rebind = 0
  let stopped = false
  const start = () => {
    runtime = options.interactions === undefined ? startPageInteractions() : startInteractions(options.interactions)
  }

  // An island's `playInteraction`: its tree's interaction, from the element whose action ran. What the page can't
  // play (`unknown`, `ambiguous`, `not-playable`) is reported like the runtime's other problems, never thrown.
  const play = (event: Event) => {
    const detail = (event as CustomEvent<{ interaction?: unknown, tree?: unknown, from?: unknown }>).detail
    if (typeof detail?.interaction !== 'string') return
    void runtime?.play(detail.interaction, {
      ...(typeof detail.tree === 'string' ? { tree: detail.tree } : {}),
      ...(detail.from instanceof Element ? { from: detail.from } : {})
    }).catch(browserHost()?.onError ?? console.error)
  }
  document.addEventListener('shade:interaction', play)
  // The pause control's press; a runtime started later reads the kept choice itself.
  const motion = (event: Event) => runtime?.pause((event as CustomEvent<{ paused?: unknown }>).detail?.paused === true)
  document.addEventListener(MOTION_EVENT, motion)

  // An island that removed or added marked elements: the runtime binds the new ones and lets the old go, once per frame.
  const marked = (nodes: NodeList) => [...nodes].some(node =>
    node instanceof Element && (node.hasAttribute(INTERACTION_ATTRIBUTE) || node.querySelector(`[${INTERACTION_ATTRIBUTE}]`) !== null))
  const observer = new MutationObserver((records) => {
    if (!records.some(record => marked(record.removedNodes) || marked(record.addedNodes)) || rebind) return
    rebind = requestAnimationFrame(() => {
      rebind = 0
      runtime?.rebind()
    })
  })
  observer.observe(document.body, { childList: true, subtree: true })

  void (options.islandsReady ?? Promise.resolve()).then(() => requestAnimationFrame(() => {
    if (!stopped) start()
  }))
  return () => {
    stopped = true
    document.removeEventListener('shade:interaction', play)
    document.removeEventListener(MOTION_EVENT, motion)
    observer.disconnect()
    if (rebind) cancelAnimationFrame(rebind)
    runtime?.stop()
    runtime = null
  }
}
