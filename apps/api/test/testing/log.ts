import { configureLog } from '@shadestack/core/services'

/** The log lines written until `restore` is called, parsed (decision 0019 point 11): for tests that check what is logged. */
export function captureLog(): { lines: Record<string, unknown>[], restore: () => void } {
  const lines: Record<string, unknown>[] = []
  const restore = configureLog({ write: line => void lines.push(JSON.parse(line) as Record<string, unknown>) })
  return { lines, restore }
}
