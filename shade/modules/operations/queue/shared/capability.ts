import * as z from 'zod'
import { CapabilityDataSchema } from '../../../../kernel/modules/capabilities/index.ts'

/** A job's name: a short key. */
const ShortName = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/, 'Use lowercase letters, digits and dashes').max(40)

/**
 * `queue` (decision 0007 point 8.4): each of the module's jobs with its tries, its first wait (doubling to an hour), how
 * many at once and how long a try may take, and what the jobs keep (decision 0017).
 */
export const QueueParamsSchema = z.strictObject({
  queues: z.record(ShortName, z.strictObject({
    retries: z.number().int().min(0).max(20),
    backoffMs: z.number().int().min(0).max(3_600_000),
    concurrency: z.number().int().min(1).max(10),
    timeoutMs: z.number().int().min(1000).max(55_000).optional()
  })),
  data: CapabilityDataSchema
})
