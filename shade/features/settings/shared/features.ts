import * as z from 'zod'

/** One optional core feature and whether it is on (decision 0032, point 5). */
export interface FeatureInfo {
  /** The feature's folder name: `calendars`, `payments`, `data`, `forms`, `webhooks`, `live`, `notify`, `files`. */
  name: string
  enabled: boolean
}

export const SetFeatureInput = z.object({ enabled: z.boolean() })
export type SetFeatureInput = z.infer<typeof SetFeatureInput>
