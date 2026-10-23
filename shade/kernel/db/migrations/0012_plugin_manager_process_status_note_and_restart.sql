-- Processes (decision 0010 point 16; plugin platform design §4.4, §7.1 item 10): a process's status gains a note
-- beside its state ("standby on <holder>" for a singleton another worker runs) and when an admin last asked for a
-- Restart, which the workers follow (the `plugins` message only says "re-read"). Only adds; the table is empty until
-- the supervisor writes it.
ALTER TABLE "plugin_process_status" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "plugin_process_status" ADD COLUMN "restart_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "plugin_process_status" ADD CONSTRAINT "plugin_process_status_note_check" CHECK (char_length("plugin_process_status"."note") <= 200);