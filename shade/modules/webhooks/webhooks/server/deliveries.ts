import { and, count, eq } from 'drizzle-orm'
import type { DataContext } from '../../../../kernel/data/module-data.ts'
import { db } from './data.ts'
import { webhookDeliveries } from './webhooks.sql.ts'

/*
 * The deliveries' health count, kept apart from webhooks.ts so the packages module's bridge (bridge.ts) reads it
 * without loading the whole part (webhooks.ts subscribes to every external event at load).
 */

/** How many of a module's events did not get through after all their tries, waiting to be sent again (its health). */
export async function failedWebhooksOf(ctx: DataContext, plugin: string): Promise<number> {
  const [row] = await db(ctx).select({ value: count() }).from(webhookDeliveries).where(and(eq(webhookDeliveries.module, plugin), eq(webhookDeliveries.status, 'failed')))
  return row?.value ?? 0
}
