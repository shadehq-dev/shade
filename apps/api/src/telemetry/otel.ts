import { context, ROOT_CONTEXT, SeverityNumber, SpanKind, SpanStatusCode, trace, type Attributes, type Context, type Link, type SpanContext } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import { resourceFromAttributes } from '@opentelemetry/resources'
import { BatchLogRecordProcessor, LoggerProvider, type LogRecordProcessor } from '@opentelemetry/sdk-logs'
import { BatchSpanProcessor, TracerProvider, type SpanProcessor } from '@opentelemetry/sdk-trace'
import { configureTrace, parseTraceParent, SHADE_VERSION, type SpanOptions, type TraceDriver, type TraceLevel } from '@shadestack/core/services'
import type { Telemetry } from './start.ts'

/*
 * OpenTelemetry behind the kernel's trace port (decision 0018 point 11.3). Loaded only by `start.ts`, only when the operator
 * set an exporter. Everything the port is given is already free of personal data (route patterns, hosts, fixed names); this
 * file adds none: it records no exception messages or stacks, only the error's class.
 */

export interface OtelParts {
  serviceName: string
  role: string
  spanProcessors: SpanProcessor[]
  logProcessors: LogRecordProcessor[]
}

const KINDS = { internal: SpanKind.INTERNAL, server: SpanKind.SERVER, client: SpanKind.CLIENT, consumer: SpanKind.CONSUMER } as const

const SEVERITY: Record<TraceLevel, SeverityNumber> = {
  debug: SeverityNumber.DEBUG,
  info: SeverityNumber.INFO,
  warn: SeverityNumber.WARN,
  error: SeverityNumber.ERROR
}

/** A remote or linked span's context from a `traceparent` the kernel already checked. */
function contextOf(traceparent: string): SpanContext | undefined {
  const parsed = parseTraceParent(traceparent, true)
  return parsed && { traceId: parsed.traceId, spanId: parsed.spanId, traceFlags: parsed.flags, isRemote: true }
}

/** Attribute values OpenTelemetry takes: text, numbers and booleans; anything else (a nested field of a log line) as JSON text. */
function attributesOf(values: Readonly<Record<string, unknown>>): Attributes {
  const out: Attributes = {}
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined || value === null) continue
    out[key] = typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : JSON.stringify(value)
  }
  return out
}

/**
 * The driver over the given processors (the OTLP ones in production, in-memory ones in tests). Sets the async context
 * manager the active span needs; `stop` flushes, shuts the providers down and takes the manager away again.
 */
export function createOtel(parts: OtelParts): { driver: TraceDriver, flush: () => Promise<void>, stop: () => Promise<void> } {
  const resource = resourceFromAttributes({ 'service.name': parts.serviceName, 'service.version': SHADE_VERSION, 'shade.role': parts.role })
  const tracers = new TracerProvider({ resource, spanProcessors: parts.spanProcessors })
  const loggers = new LoggerProvider({ resource, processors: parts.logProcessors })
  const tracer = tracers.getTracer('shade', SHADE_VERSION)
  const logger = loggers.getLogger('shade', SHADE_VERSION)
  const manager = new AsyncLocalStorageContextManager().enable()
  context.setGlobalContextManager(manager)

  const driver: TraceDriver = {
    span(name, attributes, options: SpanOptions, work) {
      const remote = options.parent ? contextOf(options.parent) : undefined
      const base: Context = options.root || remote ? ROOT_CONTEXT : context.active()
      const parent = remote ? trace.setSpanContext(base, remote) : base
      const links: Link[] = (options.links ?? []).flatMap((link) => {
        const linked = contextOf(link)
        return linked ? [{ context: linked }] : []
      })
      const current = tracer.startSpan(name, { kind: KINDS[options.kind ?? 'internal'], attributes: attributesOf(attributes), links }, parent)
      const fail = (type?: string) => {
        current.setStatus({ code: SpanStatusCode.ERROR })
        if (type) current.setAttribute('error.type', type.slice(0, 100))
      }
      return context.with(trace.setSpan(parent, current), async () => {
        try {
          return await work({
            set: (key, value) => void current.setAttribute(key, value),
            rename: renamed => void current.updateName(renamed),
            fail
          })
        } catch (error) {
          // The class only: a message may hold what a person typed.
          fail(error instanceof Error ? error.name : 'Error')
          throw error
        } finally {
          current.end()
        }
      })
    },
    active() {
      const active = trace.getActiveSpan()?.spanContext()
      return active && trace.isSpanContextValid(active) ? { traceId: active.traceId, spanId: active.spanId } : undefined
    },
    log(level, message, attributes) {
      logger.emit({ severityNumber: SEVERITY[level], severityText: level.toUpperCase(), body: message, attributes: attributesOf(attributes) })
    }
  }

  return {
    driver,
    /** Sends what is queued now (tests read the exporters after it). */
    async flush() {
      await Promise.all([tracers.forceFlush(), loggers.forceFlush()])
    },
    async stop() {
      await Promise.allSettled([tracers.shutdown(), loggers.shutdown()])
      context.disable()
    }
  }
}

/** The OTLP exporters over HTTP at `endpoint` (`/v1/traces`, `/v1/logs`), with the operator's headers. */
export function startOtel(options: { endpoint: string, headers: Record<string, string>, serviceName: string, role: string }): Telemetry {
  const { headers } = options
  const { driver, stop } = createOtel({
    serviceName: options.serviceName,
    role: options.role,
    spanProcessors: [new BatchSpanProcessor({ exporter: new OTLPTraceExporter({ url: `${options.endpoint}/v1/traces`, headers }) })],
    logProcessors: [new BatchLogRecordProcessor({ exporter: new OTLPLogExporter({ url: `${options.endpoint}/v1/logs`, headers }) })]
  })
  const undo = configureTrace(driver)
  return {
    async stop() {
      undo()
      await stop()
    }
  }
}
