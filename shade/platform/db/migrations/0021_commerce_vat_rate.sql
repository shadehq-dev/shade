ALTER TABLE "commerce_products" ADD COLUMN "vat_rate" text;--> statement-breakpoint
ALTER TABLE "commerce_products_versions" ADD COLUMN "vat_rate" text;--> statement-breakpoint
ALTER TABLE "commerce_products" ADD CONSTRAINT "commerce_products_vat_rate_check" CHECK ("commerce_products"."vat_rate" in ('21', '9', '0'));--> statement-breakpoint
-- Products from before VAT rates existed are standard-rate (decision 0028).
UPDATE "commerce_products" SET "vat_rate" = '21' WHERE "vat_rate" IS NULL;--> statement-breakpoint
UPDATE "commerce_products_versions" SET "vat_rate" = '21' WHERE "vat_rate" IS NULL;
