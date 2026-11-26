import { configureTrace } from '@shadestack/core/services'
import { InMemoryLogRecordExporter, SimpleLogRecordProcessor } from '@opentelemetry/sdk-logs'
import { InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace'
import { createOtel } from '../../src/telemetry/otel.ts'

/**
 * The real OpenTelemetry driver (decision 0018 point 11.3) with in-memory exporters, set as the kernel's trace port until
 * `stop`: for tests that check what would leave the instance.
 */
export function inMemoryOtel() {
  const spans = new InMemorySpanExporter()
  const logs = new InMemoryLogRecordExporter()
  const { driver, flush, stop } = createOtel({ serviceName: 'shade-test', role: 'admin', spanProcessors: [new SimpleSpanProcessor({ exporter: spans })], logProcessors: [new SimpleLogRecordProcessor({ exporter: logs })] })
  const restore = configureTrace(driver)
  return {
    spans,
    logs,
    /** Waits for the processors to hand over what they hold. */
    flush,
    /** Everything that would leave, as one text: names, attributes, links, events, resources and log records. */
    everything: () => JSON.stringify({ spans: spans.getFinishedSpans().map(span => ({ name: span.name, attributes: span.attributes, events: span.events, links: span.links, status: span.status, resource: span.resource.attributes })), logs: logs.getFinishedLogRecords().map(record => ({ body: record.body, attributes: record.attributes })) }),
    async stop() {
      restore()
      await stop()
    }
  }
}
