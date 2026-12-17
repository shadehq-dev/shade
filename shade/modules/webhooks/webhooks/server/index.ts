/*
 * The webhooks part's front door (decision 0003): outgoing signed webhooks (decision 0013 point 16), the addresses an
 * admin sets up, the events modules send there, and the delivery log.
 */
export * from './webhooks.ts'
// The signing helpers are the kernel's (kernel/post-webhook.ts, RS9e), re-exported here for the door's readers.
export { generateWebhookSecret, webhookHeaders } from '../../../../kernel/post-webhook.ts'
// Rotating APP_SECRET (decision 0007 point 12): the signing secrets counted and sealed again.
export { countOldWebhookSecrets, resealWebhookSecrets, sampleWebhookSecrets } from './secrets-rotation.ts'
