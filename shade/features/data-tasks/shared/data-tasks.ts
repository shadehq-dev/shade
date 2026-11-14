/** A background data task's state (decision 0002 point 6.1). */
export const DATA_TASK_STATES = ['pending', 'running', 'done', 'failed', 'paused'] as const
export type DataTaskState = (typeof DATA_TASK_STATES)[number]

/** A task as Settings shows it: where it is, how far it got and how its last try failed. */
export interface DataTaskView {
  /** `core:<name>` or `<plugin>:<name>`. */
  id: string
  version: number
  state: DataTaskState
  processed: number
  /** How many rows there are; null when the task never said. */
  total: number | null
  /** Failed tries of the batch under way. */
  attempts: number
  lastError: string | null
  startedAt: string | null
  finishedAt: string | null
}
