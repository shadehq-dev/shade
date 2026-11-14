/*
 * The webhooks part's front door (decision 0004): outgoing signed webhooks (decision 0010 point 20), the addresses an
 * admin sets up, the events plugins send there, and the delivery log.
 */
export * from './webhooks.ts'
export { generateWebhookSecret, signWebhook, webhookHeaders } from './signing.ts'
// Rotating APP_SECRET (decision 0003 point 12): the signing secrets counted and sealed again.
export { countOldWebhookSecrets, resealWebhookSecrets } from './secrets-rotation.ts'
