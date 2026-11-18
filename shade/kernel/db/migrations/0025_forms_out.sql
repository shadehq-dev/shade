-- The form builder leaves core for the forms plugin (decision 0049 point 3, batch E3a, 18 November 2026): drops the forms
-- collection's tables and the submissions, plugin connections and deliveries; the plugin keeps its own.
DROP TABLE "forms" CASCADE;--> statement-breakpoint
DROP TABLE "forms_fields" CASCADE;--> statement-breakpoint
DROP TABLE "forms_fields_locales" CASCADE;--> statement-breakpoint
DROP TABLE "forms_locales" CASCADE;--> statement-breakpoint
DROP TABLE "forms_versions" CASCADE;--> statement-breakpoint
DROP TABLE "forms_versions_fields" CASCADE;--> statement-breakpoint
DROP TABLE "forms_versions_fields_locales" CASCADE;--> statement-breakpoint
DROP TABLE "forms_versions_locales" CASCADE;--> statement-breakpoint
DROP TABLE "form_plugin_connections" CASCADE;--> statement-breakpoint
DROP TABLE "form_submission_deliveries" CASCADE;--> statement-breakpoint
DROP TABLE "form_submissions" CASCADE;