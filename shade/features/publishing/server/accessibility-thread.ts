// The accessibility check's worker thread (decision 0013; accessibility.ts): checks the page it is given and posts the
// report back. The API builds it as its own file (`dist/accessibility-thread.mjs`), next to the server.
import { parentPort, workerData } from 'node:worker_threads'
import { checkAccessibility } from '@shadestack/a11y'
import type { AccessibilityThreadAnswer, AccessibilityThreadMessage } from './accessibility'

const { input } = workerData as AccessibilityThreadMessage
parentPort?.postMessage({ type: 'accessibility-report', report: checkAccessibility(input) } satisfies AccessibilityThreadAnswer)
