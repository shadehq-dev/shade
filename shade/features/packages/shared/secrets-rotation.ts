/*
 * Rotating APP_SECRET (decision 0007 point 12): what the admin shows while APP_SECRET_PREVIOUS is set
 * (GET /api/health/secrets).
 */

/** Whether APP_SECRET is being rotated, and how far `rotate-secrets` got. */
export interface SecretsRotationStatus {
  /** How many previous secrets APP_SECRET_PREVIOUS holds; 0 when it is not set. */
  previousKeys: number
  /** Core's stored values not yet sealed with the current APP_SECRET (modules' own tables are not counted). */
  oldValues: number
  /**
   * Whether `rotate-secrets` has finished with the current APP_SECRET: a run that left nothing, modules' own values
   * included. Until it has, the old secret must stay.
   */
  finished: boolean
}
