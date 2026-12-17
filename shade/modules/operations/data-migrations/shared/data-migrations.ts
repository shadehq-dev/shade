import { DATA_MIGRATION_STATES, type DataMigrationState } from '../../../../kernel/upgrades/data-migrations.ts'

export { DATA_MIGRATION_STATES, type DataMigrationState }

/** A task as Settings shows it: where it is, how far it got and how its last try failed. */
export interface DataMigrationView {
  /** `core:<name>` or `<module>:<name>`. */
  id: string
  version: number
  state: DataMigrationState
  processed: number
  /** How many rows there are; null when the task never said. */
  total: number | null
  /** Failed tries of the batch under way. */
  attempts: number
  lastError: string | null
  startedAt: string | null
  finishedAt: string | null
}
