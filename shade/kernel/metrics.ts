/*
 * Metrics (decision 0019 point 11.4): a small registry of counters, gauges and histograms with fixed label sets, rendered in
 * the Prometheus text exposition format (version 0.0.4). No dependency, no Node import (the admin's browser bundle reaches
 * the kernel through `context.ts`): the API serves it on a port of its own (`apps/api/src/metrics/`).
 *
 * Privacy and memory (decision 0019 point 11.6): every label is declared with the values it may take. A value outside them
 * is counted as `other`, so neither a visitor nor a plugin can add a series or put text in one. A label is one of:
 * - a list or a set of values (a set may grow as the code registers queues, plugins and schedules);
 * - a function that gives the values when a series is recorded (the installed plugins' names);
 * - `{ max }` for names that only the code makes, such as route patterns: the first `max` distinct ones, then `other`.
 * A value longer than 100 characters is `other` as well. Nothing here ever sees an id, a path, an address or visitor input.
 */

/** The values a label may take (see above). */
export type LabelValues = readonly string[] | ReadonlySet<string> | (() => Iterable<string>) | { max: number }

type Labels<L extends string> = Readonly<Partial<Record<L, string>>>

export interface MetricOptions<L extends string> {
  /** `shade_<what>`, with `_total` for a counter and the unit (`_seconds`, `_bytes`) at the end. */
  name: string
  help: string
  /** Every label this metric has, with the values it may take. */
  labels?: Record<L, LabelValues>
}

export interface HistogramOptions<L extends string> extends MetricOptions<L> {
  /** Upper bounds, ascending; `+Inf` is added. */
  buckets: readonly number[]
}

/** The value a label takes when what was given is not one of its values. */
export const OTHER = 'other'
const MAX_LABEL_LENGTH = 100
const NAME = /^[a-zA-Z_:][a-zA-Z0-9_:]*$/
const LABEL = /^[a-zA-Z_][a-zA-Z0-9_]*$/

/** A metric's labels and how a value is folded into them. */
class LabelSet<L extends string> {
  readonly names: readonly L[]
  readonly #values: Record<string, LabelValues>
  readonly #seen = new Map<string, Set<string>>()

  constructor(metric: string, labels: Record<L, LabelValues> | undefined) {
    this.names = Object.keys(labels ?? {}) as L[]
    this.#values = (labels ?? {}) as Record<string, LabelValues>
    for (const name of this.names) {
      if (!LABEL.test(name) || name.startsWith('__') || name === 'le') throw new Error(`The metric ${metric} has a label that cannot be one: ${name}`)
    }
  }

  /** The values of `given` in the order of the labels, each one of its values or `other`. */
  fold(given: Labels<L> | undefined): string[] {
    return this.names.map((name) => {
      const value = given?.[name]
      if (value === undefined || value.length > MAX_LABEL_LENGTH) return OTHER
      const allowed = this.#values[name]!
      if (typeof allowed === 'function') {
        for (const candidate of allowed()) if (candidate === value) return value
        return OTHER
      }
      if (Array.isArray(allowed)) return (allowed as readonly string[]).includes(value) ? value : OTHER
      if ('max' in allowed) {
        let seen = this.#seen.get(name)
        if (!seen) this.#seen.set(name, seen = new Set())
        if (seen.has(value)) return value
        if (seen.size >= allowed.max) return OTHER
        seen.add(value)
        return value
      }
      return (allowed as ReadonlySet<string>).has(value) ? value : OTHER
    })
  }
}

const escapeHelp = (text: string) => text.replaceAll('\\', '\\\\').replaceAll('\n', '\\n')
const escapeValue = (text: string) => text.replaceAll('\\', '\\\\').replaceAll('\n', '\\n').replaceAll('"', '\\"')

/** A sample's number as the format writes it. */
export function formatNumber(value: number): string {
  if (Number.isNaN(value)) return 'NaN'
  if (value === Infinity) return '+Inf'
  if (value === -Infinity) return '-Inf'
  return String(value)
}

const pairs = (names: readonly string[], values: readonly string[]) => names.map((name, index) => `${name}="${escapeValue(values[index]!)}"`)

/** What the registry reads of any metric. */
interface Instrument {
  readonly name: string
  render(constant: readonly string[]): string[]
}

abstract class Metric<L extends string> implements Instrument {
  readonly name: string
  protected readonly help: string
  protected readonly labels: LabelSet<L>
  protected readonly kind: 'counter' | 'gauge' | 'histogram'

  constructor(options: MetricOptions<L>, kind: 'counter' | 'gauge' | 'histogram') {
    this.kind = kind
    if (!NAME.test(options.name)) throw new Error(`The metric name ${options.name} is not a Prometheus name`)
    this.name = options.name
    this.help = options.help
    this.labels = new LabelSet(options.name, options.labels)
  }

  protected header(): string[] {
    return [`# HELP ${this.name} ${escapeHelp(this.help)}`, `# TYPE ${this.name} ${this.kind}`]
  }

  protected line(name: string, constant: readonly string[], values: readonly string[], extra: readonly string[], value: number): string {
    const all = [...constant, ...pairs(this.labels.names, values), ...extra]
    return `${name}${all.length ? `{${all.join(',')}}` : ''} ${formatNumber(value)}`
  }

  abstract render(constant: readonly string[]): string[]
}

/** A number that only goes up. */
export class Counter<L extends string = never> extends Metric<L> {
  readonly #series = new Map<string, { values: string[], value: number }>()

  constructor(options: MetricOptions<L>) {
    super(options, 'counter')
  }

  inc(labels?: Labels<L>, by = 1): void {
    if (!(by >= 0)) return
    const values = this.labels.fold(labels)
    const key = values.join('\0')
    const series = this.#series.get(key)
    if (series) series.value += by
    else this.#series.set(key, { values, value: by })
  }

  /** Forgets every series (tests). */
  reset(): void {
    this.#series.clear()
  }

  render(constant: readonly string[]): string[] {
    const series = [...this.#series.values()]
    // A counter without labels says 0 before it counts.
    if (!series.length && !this.labels.names.length) series.push({ values: [], value: 0 })
    return [...this.header(), ...series.map(one => this.line(this.name, constant, one.values, [], one.value))]
  }
}

/** A number that goes up and down. */
export class Gauge<L extends string = never> extends Metric<L> {
  #series = new Map<string, { values: string[], value: number }>()

  constructor(options: MetricOptions<L>) {
    super(options, 'gauge')
  }

  set(labels: Labels<L> | undefined, value: number): void {
    const values = this.labels.fold(labels)
    this.#series.set(values.join('\0'), { values, value })
  }

  inc(labels?: Labels<L>, by = 1): void {
    const values = this.labels.fold(labels)
    const key = values.join('\0')
    const series = this.#series.get(key)
    if (series) series.value += by
    else this.#series.set(key, { values, value: by })
  }

  dec(labels?: Labels<L>, by = 1): void {
    this.inc(labels, -by)
  }

  /** Forgets every series. */
  reset(): void {
    this.#series.clear()
  }

  /** Forgets one series. */
  delete(labels?: Labels<L>): void {
    this.#series.delete(this.labels.fold(labels).join('\0'))
  }

  /** Replaces every series with `next` (a collector's answer): the labels folded the same way. */
  replace(next: readonly { labels: Labels<L> | undefined, value: number }[]): void {
    const series = new Map<string, { values: string[], value: number }>()
    for (const { labels, value } of next) {
      const values = this.labels.fold(labels)
      series.set(values.join('\0'), { values, value })
    }
    this.#series = series
  }

  render(constant: readonly string[]): string[] {
    const series = [...this.#series.values()]
    if (!series.length && !this.labels.names.length) series.push({ values: [], value: 0 })
    return [...this.header(), ...series.map(one => this.line(this.name, constant, one.values, [], one.value))]
  }
}

/** Observations counted into buckets, with their sum and count. */
export class Histogram<L extends string = never> extends Metric<L> {
  readonly #buckets: readonly number[]
  readonly #series = new Map<string, { values: string[], counts: number[], sum: number, count: number }>()

  constructor(options: HistogramOptions<L>) {
    super(options, 'histogram')
    if (!options.buckets.length || options.buckets.some((bound, index) => !Number.isFinite(bound) || (index > 0 && bound <= options.buckets[index - 1]!))) {
      throw new Error(`The histogram ${options.name} needs finite buckets in ascending order`)
    }
    this.#buckets = options.buckets
  }

  observe(labels: Labels<L> | undefined, value: number): void {
    if (!Number.isFinite(value)) return
    const values = this.labels.fold(labels)
    const key = values.join('\0')
    let series = this.#series.get(key)
    if (!series) this.#series.set(key, series = { values, counts: this.#buckets.map(() => 0), sum: 0, count: 0 })
    // Cumulative buckets are worked out when rendering: a value counts in the first bucket it fits.
    const at = this.#buckets.findIndex(bound => value <= bound)
    if (at >= 0) series.counts[at]!++
    series.sum += value
    series.count++
  }

  /** Forgets every series (tests). */
  reset(): void {
    this.#series.clear()
  }

  render(constant: readonly string[]): string[] {
    const lines = this.header()
    for (const series of this.#series.values()) {
      let cumulative = 0
      this.#buckets.forEach((bound, index) => {
        cumulative += series.counts[index]!
        lines.push(this.line(`${this.name}_bucket`, constant, series.values, [`le="${formatNumber(bound)}"`], cumulative))
      })
      lines.push(this.line(`${this.name}_bucket`, constant, series.values, ['le="+Inf"'], series.count))
      lines.push(this.line(`${this.name}_sum`, constant, series.values, [], series.sum))
      lines.push(this.line(`${this.name}_count`, constant, series.values, [], series.count))
    }
    return lines
  }
}

/** What a collector may set: a gauge it owns, with the labels of that gauge. */
export type CollectorSet = <L extends string>(gauge: Gauge<L>, labels: Labels<L> | undefined, value: number) => void

export interface CollectorOptions {
  /** Its name, as `shade_collector_up{collector="…"}` shows it (a word of the code's own). */
  name: string
  /** The gauges it fills: replaced whole at each scrape, and empty when it fails, so a number is never stale. */
  gauges: readonly Gauge<string>[]
  /** Reads what it needs and calls `set` for each series. Given an abort signal for its time limit. */
  collect: (set: CollectorSet, signal: AbortSignal) => Promise<void>
  /** Its time limit in milliseconds (default 2000): a slow database does not hang the scrape. */
  timeoutMs?: number
}

export interface RenderOptions {
  /** Called for a collector that failed or ran out of time, with its name. */
  onError?: (collector: string, error: unknown) => void
}

/** Metrics of one process. */
export class MetricsRegistry {
  readonly #instruments = new Map<string, Instrument>()
  readonly #collectors = new Set<CollectorOptions>()
  #constant: string[] = []
  readonly #up = new Gauge<'collector'>({
    name: 'shade_collector_up',
    help: 'Whether a scrape-time collector answered within its time limit (1) or failed (0).',
    labels: { collector: { max: 50 } }
  })

  /** Labels on every series, such as the container role: `{ role: 'worker' }`. */
  setConstantLabels(labels: Readonly<Record<string, string>>): void {
    this.#constant = Object.entries(labels).map(([name, value]) => {
      if (!LABEL.test(name)) throw new Error(`The constant label ${name} is not a Prometheus label name`)
      return `${name}="${escapeValue(value)}"`
    })
  }

  /** A counter, or the one already made under this name. */
  counter<L extends string = never>(options: MetricOptions<L>): Counter<L> {
    return this.#make(options.name, Counter, () => new Counter(options))
  }

  gauge<L extends string = never>(options: MetricOptions<L>): Gauge<L> {
    return this.#make(options.name, Gauge, () => new Gauge(options))
  }

  histogram<L extends string = never>(options: HistogramOptions<L>): Histogram<L> {
    return this.#make(options.name, Histogram, () => new Histogram(options))
  }

  #make<T extends Instrument>(name: string, kind: abstract new (...args: never[]) => T, create: () => T): T {
    const existing = this.#instruments.get(name)
    if (existing) {
      // A module evaluated again (development, tests) asks for the same metric: it is the one already there.
      if (!(existing instanceof kind)) throw new Error(`The metric ${name} is there already as another kind`)
      return existing
    }
    const made = create()
    this.#instruments.set(name, made)
    return made
  }

  /** Adds a collector that runs at each scrape. Returns a function that removes it. */
  collector(options: CollectorOptions): () => void {
    this.#collectors.add(options)
    return () => {
      this.#collectors.delete(options)
      this.#up.delete({ collector: options.name })
    }
  }

  /** Runs the collectors (in parallel, each within its time limit, one failing leaves the others) and writes every metric. */
  async render(options: RenderOptions = {}): Promise<string> {
    await Promise.all([...this.#collectors].map(collector => this.#collect(collector, options)))
    const lines = [...this.#instruments.values(), this.#up].flatMap(instrument => instrument.render(this.#constant))
    return `${lines.join('\n')}\n`
  }

  async #collect(collector: CollectorOptions, options: RenderOptions): Promise<void> {
    // Keyed by the gauge itself: each collector's gauges have label names of their own.
    const series = new Map<object, { labels: Labels<string> | undefined, value: number }[]>()
    const abort = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const timedOut = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error(`The collector ${collector.name} did not answer within ${collector.timeoutMs ?? 2000} ms`)
          abort.abort(error)
          reject(error)
        }, collector.timeoutMs ?? 2000)
      })
      const set: CollectorSet = (gauge, labels, value) => {
        const list = series.get(gauge) ?? []
        list.push({ labels: labels as Labels<string> | undefined, value })
        series.set(gauge, list)
      }
      const work = collector.collect(set, abort.signal)
      // Whichever loses the race must not become an unhandled rejection.
      work.catch(() => {})
      await Promise.race([work, timedOut])
      for (const gauge of collector.gauges) gauge.replace(series.get(gauge) ?? [])
      this.#up.set({ collector: collector.name }, 1)
    } catch (error) {
      for (const gauge of collector.gauges) gauge.reset()
      this.#up.set({ collector: collector.name }, 0)
      try {
        options.onError?.(collector.name, error)
      } catch {
        // Reporting must not fail the scrape.
      }
    } finally {
      clearTimeout(timer)
    }
  }
}

/** The process's metrics: the code that counts something registers its metric here, and the API serves it. */
export const metrics = new MetricsRegistry()

/** Latencies in seconds, from 5 ms to 10 s. */
export const DURATION_BUCKETS: readonly number[] = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10]
