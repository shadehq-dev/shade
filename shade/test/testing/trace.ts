import { AsyncLocalStorage } from 'node:async_hooks'
import { configureTrace, parseTraceParent, type SpanOptions, type SpanValue } from '../../kernel/trace.ts'

/** A span the fake driver saw. */
export interface RecordedSpan {
  name: string
  attributes: Record<string, SpanValue | undefined>
  options: SpanOptions
  traceId: string
  spanId: string
  /** The span it ran inside, or the remote `traceparent`'s span. */
  parentSpanId: string | undefined
  /** The `traceparent`s it links to. */
  links: readonly string[]
  failed: boolean
}

let counter = 0
const hex = (length: number) => (++counter).toString(16).padStart(length, '0')

/**
 * A trace driver that keeps what it was asked for (decision 0018 point 11.3), for the kernel's and the services' tests: spans
 * with their parents and links, and the active span through the async context, without OpenTelemetry (the API's tests use
 * the real driver). Returns the spans, in the order they started, and `restore`.
 */
export function recordSpans(): { spans: RecordedSpan[], restore: () => void } {
  const spans: RecordedSpan[] = []
  const active = new AsyncLocalStorage<{ traceId: string, spanId: string }>()
  const restore = configureTrace({
    span: async (name, attributes, options, work) => {
      const parent = options.root ? undefined : active.getStore()
      const remote = options.parent ? parseTraceParent(options.parent, true) : undefined
      const recorded: RecordedSpan = {
        name,
        attributes: { ...attributes },
        options,
        traceId: remote?.traceId ?? parent?.traceId ?? hex(32),
        spanId: hex(16),
        parentSpanId: remote?.spanId ?? parent?.spanId,
        links: options.links ?? [],
        failed: false
      }
      spans.push(recorded)
      return active.run({ traceId: recorded.traceId, spanId: recorded.spanId }, async () => {
        try {
          return await work({
            set: (key, value) => void (recorded.attributes[key] = value),
            rename: renamed => void (recorded.name = renamed),
            fail: () => void (recorded.failed = true)
          })
        } catch (error) {
          recorded.failed = true
          throw error
        }
      })
    },
    active: () => active.getStore(),
    log: () => {}
  })
  return { spans, restore }
}
