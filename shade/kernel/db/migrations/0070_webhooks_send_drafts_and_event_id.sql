-- Webhooks as an adapter of the event bus (decision 0051 point 6, P2b part 4): an address may take an entry's drafts
-- (`webhook_endpoints.send_drafts`, off for every address), and a delivery names the event it sends
-- (`webhook_deliveries.event_id`, null for those before), one per address and event.
ALTER TABLE "webhook_deliveries" ADD COLUMN "event_id" uuid;--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD COLUMN "send_drafts" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "webhook_deliveries_endpoint_event_idx" ON "webhook_deliveries" USING btree ("endpoint_id","event_id") WHERE "webhook_deliveries"."event_id" is not null;