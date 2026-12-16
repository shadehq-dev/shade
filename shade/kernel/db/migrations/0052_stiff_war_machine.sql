-- New table `sample_items`: every row a flavour's signed sample content imported, listed as its module,
-- its table and its row's id, so "Remove sample content" deletes exactly those (batch RS6f, 16 December 2026).
CREATE TABLE "sample_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"flavour" text NOT NULL,
	"module" text NOT NULL,
	"table" text NOT NULL,
	"row_id" text NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sample_items_module_table_row_unique" UNIQUE("module","table","row_id")
);
