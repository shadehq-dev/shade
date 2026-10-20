// The accessibility check's worker thread (decision 0059; accessibility.ts): checks the page it is given and posts the
// report back. The API builds it as its own file (`dist/accessibility-worker.mjs`), next to the server.
import { parentPort, workerData } from 'node:worker_threads'
import { checkAccessibility } from '@shadestack/a11y'
import type { AccessibilityWorkerMessage } from './accessibility'

const { input } = workerData as AccessibilityWorkerMessage
parentPort?.postMessage(checkAccessibility(input))
