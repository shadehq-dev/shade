import type { InteractionHost } from '../../src/runtime.ts'

/*
 * A fake browser for the runtime's tests, on Node's own `EventTarget` (the repository has no DOM library, and the
 * runtime asks little of the DOM): elements with attributes, children and the selectors the runtime writes, the
 * Web Animations calls it makes, media queries, an intersection observer and animation frames the test drives.
 */

const SELECTOR = /^\[data-shade-interaction="([^"]*)"\]$/

/** An animation as `element.animate()` gives it, recording what the runtime asks of it. */
export class FakeAnimation {
  playState: 'running' | 'paused' | 'finished' | 'idle' = 'running'
  playbackRate = 1
  currentTime: number | null = 0
  readonly calls: string[] = []
  readonly finished: Promise<FakeAnimation>
  private settle!: (animation: FakeAnimation) => void
  private abort!: (error: Error) => void

  readonly element: FakeElement
  readonly keyframes: Keyframe[]
  readonly options: KeyframeAnimationOptions

  constructor(element: FakeElement, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
    this.element = element
    this.keyframes = keyframes
    this.options = options
    this.finished = new Promise((resolve, reject) => {
      this.settle = resolve
      this.abort = reject
    })
    // Never left unhandled in a test that doesn't wait for it.
    this.finished.catch(() => undefined)
  }

  play() {
    this.calls.push('play')
    this.playState = 'running'
  }

  pause() {
    this.calls.push('pause')
    this.playState = 'paused'
  }

  reverse() {
    this.calls.push('reverse')
    this.playbackRate = -this.playbackRate
    this.playState = 'running'
  }

  cancel() {
    this.calls.push('cancel')
    this.playState = 'idle'
    this.abort(Object.assign(new Error('The animation was cancelled'), { name: 'AbortError' }))
  }

  /** What the browser does when it reaches the end. */
  finish() {
    this.playState = 'finished'
    this.settle(this)
  }
}

export class FakeElement extends EventTarget {
  readonly children: FakeElement[] = []
  parentElement: FakeElement | null = null
  readonly animations: FakeAnimation[] = []
  /** The event types listened to, and how many listeners of each are left. */
  readonly listening = new Map<string, number>()
  rect = { top: 0, height: 100 }
  /** Set, `animate()` throws this, as a browser does for keyframes it refuses. */
  animateError: Error | null = null
  private readonly attributes: Map<string, string>
  /** Attributes the runtime set: it never should. */
  readonly attributeWrites: string[] = []

  readonly tagName: string

  constructor(tagName: string, attributes: Record<string, string> = {}) {
    super()
    this.tagName = tagName
    this.attributes = new Map(Object.entries(attributes))
  }

  append(...children: FakeElement[]): this {
    for (const child of children) {
      child.parentElement = this
      this.children.push(child)
    }
    return this
  }

  /** Puts `next` where this element was, as an island's next view does. */
  replaceWith(next: FakeElement): void {
    const parent = this.parentElement
    if (!parent) throw new Error('The fake DOM replaces only an element that has a parent')
    parent.children[parent.children.indexOf(this)] = next
    next.parentElement = parent
    this.parentElement = null
  }

  /** In the page: under the `<html>` of `fakePage()`. */
  get isConnected(): boolean {
    return this.parentElement ? this.parentElement.isConnected : this.tagName === 'HTML'
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name)
  }

  setAttribute(name: string, value: string): void {
    this.attributeWrites.push(name)
    this.attributes.set(name, value)
  }

  /** Descendants, in document order. */
  * descendants(): Generator<FakeElement> {
    for (const child of this.children) {
      yield child
      yield* child.descendants()
    }
  }

  querySelectorAll(selector: string): FakeElement[] {
    // A tag: the runtime's look for a pause control.
    if (/^[a-z-]+$/.test(selector)) return [...this.descendants()].filter(element => element.tagName.toLowerCase() === selector)
    const match = SELECTOR.exec(selector)
    if (!match) throw new Error(`The fake DOM reads only the runtime's selectors, not ${selector}`)
    return [...this.descendants()].filter(element => element.getAttribute('data-shade-interaction') === match[1])
  }

  /** Only the boot's check for a marked element inside one an island removed. */
  querySelector(selector: string): FakeElement | null {
    if (selector !== '[data-shade-interaction]') throw new Error(`The fake DOM reads only the boot's selector, not ${selector}`)
    return [...this.descendants()].find(element => element.hasAttribute('data-shade-interaction')) ?? null
  }

  contains(other: unknown): boolean {
    for (let at = other instanceof FakeElement ? other : null; at; at = at.parentElement) if (at === this) return true
    return false
  }

  animate(keyframes: Keyframe[], options: KeyframeAnimationOptions): FakeAnimation {
    if (this.animateError) throw this.animateError
    const animation = new FakeAnimation(this, keyframes, options)
    this.animations.push(animation)
    return animation
  }

  getBoundingClientRect() {
    return { top: this.rect.top, height: this.rect.height, bottom: this.rect.top + this.rect.height, left: 0, right: 0, width: 0, x: 0, y: this.rect.top }
  }

  override addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: AddEventListenerOptions | boolean): void {
    this.listening.set(type, (this.listening.get(type) ?? 0) + 1)
    super.addEventListener(type, listener, options)
  }

  override removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null): void {
    this.listening.set(type, (this.listening.get(type) ?? 0) - 1)
    super.removeEventListener(type, listener)
  }
}

/** A media query list whose answer the test sets. */
export class FakeMediaQueryList extends EventTarget {
  listeners = 0
  readonly media: string
  matches: boolean
  constructor(media: string, matches: boolean) {
    super()
    this.media = media
    this.matches = matches
  }

  set(matches: boolean) {
    this.matches = matches
    this.dispatchEvent(new Event('change'))
  }

  override addEventListener(type: string, listener: EventListenerOrEventListenerObject | null): void {
    this.listeners++
    super.addEventListener(type, listener)
  }

  override removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null): void {
    this.listeners--
    super.removeEventListener(type, listener)
  }
}

export class FakeObserver {
  static made: FakeObserver[] = []
  /** Set, the next observer made throws this instead. */
  static failNext: Error | null = null
  readonly observed = new Set<FakeElement>()
  disconnected = false
  readonly callback: (entries: IntersectionObserverEntry[]) => void
  readonly options: IntersectionObserverInit
  constructor(callback: (entries: IntersectionObserverEntry[]) => void, options: IntersectionObserverInit) {
    this.callback = callback
    this.options = options
    if (FakeObserver.failNext) {
      const error = FakeObserver.failNext
      FakeObserver.failNext = null
      throw error
    }
    FakeObserver.made.push(this)
  }

  observe(element: FakeElement) {
    this.observed.add(element)
  }

  unobserve(element: FakeElement) {
    this.observed.delete(element)
  }

  disconnect() {
    this.disconnected = true
    this.observed.clear()
  }

  /**
   * Reports `element` at `ratio` in view, as the browser would: `ratio` of its height (`rect.height`) in a screen
   * `screen` pixels high.
   */
  report(element: FakeElement, ratio: number, screen = 800) {
    if (!this.observed.has(element)) return
    const height = element.rect.height
    this.callback([{
      target: element,
      isIntersecting: ratio > 0,
      intersectionRatio: ratio,
      intersectionRect: { height: ratio * height },
      boundingClientRect: { height },
      rootBounds: { height: screen }
    } as unknown as IntersectionObserverEntry])
  }
}

/** A page: `<html>` with a body, a window that scrolls, media queries, animation frames and the errors reported. */
export function fakePage() {
  const html = new FakeElement('HTML')
  const body = new FakeElement('BODY')
  html.append(body)
  const media = new Map<string, FakeMediaQueryList>()
  const queryList = (query: string) => {
    let found = media.get(query)
    if (!found) media.set(query, found = new FakeMediaQueryList(query, query !== '(prefers-reduced-motion: reduce)'))
    return found
  }
  const scroller = new EventTarget() as EventTarget & { scrollY: number, innerHeight: number, listening: number }
  Object.assign(scroller, { scrollY: 0, innerHeight: 800 })
  const documentElement = { scrollHeight: 2800 }
  let frames: (() => void)[] = []
  const errors: unknown[] = []
  FakeObserver.made = []
  FakeObserver.failNext = null
  const host: InteractionHost = {
    document: { querySelectorAll: selector => html.querySelectorAll(selector) as unknown as Element[], documentElement },
    window: scroller,
    matchMedia: queryList,
    IntersectionObserver: FakeObserver as unknown as InteractionHost['IntersectionObserver'],
    requestAnimationFrame: (callback) => {
      frames.push(callback)
      return frames.length
    },
    cancelAnimationFrame: () => {
      frames = []
    },
    onError: error => errors.push(error)
  }
  return {
    html,
    body,
    host,
    errors,
    documentElement,
    window: scroller,
    media: queryList,
    observers: () => FakeObserver.made,
    /** Sets `prefers-reduced-motion: reduce`. */
    reduceMotion: (reduce: boolean) => queryList('(prefers-reduced-motion: reduce)').set(reduce),
    /** Runs the animation frames asked for. */
    frame: () => {
      const run = frames
      frames = []
      for (const callback of run) callback()
    },
    pendingFrames: () => frames.length,
    scrollTo: (y: number) => {
      scroller.scrollY = y
      scroller.dispatchEvent(new Event('scroll'))
    }
  }
}

/** An element marked as a renderer marks the nodes interactions name. */
export const node = (tag: string, key: string | null, attributes: Record<string, string> = {}) =>
  new FakeElement(tag.toUpperCase(), key === null ? attributes : { ...attributes, 'data-shade-interaction': key })

export const event = (type: string, extra: Record<string, unknown> = {}) => Object.assign(new Event(type), extra)
