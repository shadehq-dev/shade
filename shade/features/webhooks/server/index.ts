/*
 * The webhooks part's front door (decision 0003): outgoing signed webhooks (decision 0013 point 16), the addresses an
 * admin sets up, the events plugins send there, and the delivery log.
 */
export * from './webhooks.ts'
export { generateWebhookSecret, webhookHeaders } from './signing.ts'
// Rotating APP_SECRET (decision 0007 point 12): the signing secrets counted and sealed again.
export { countOldWebhookSecrets, resealWebhookSecrets, sampleWebhookSecrets } from './secrets-rotation.ts'
