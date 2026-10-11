CREATE TABLE "public_paths" (
	"key" text PRIMARY KEY NOT NULL,
	"path" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
