-- Format 3 server packages (content-addressable storage): every file's bytes are stored once in
-- `module_package_files`, keyed by their SHA-256. The manifest in `module_packages` names the hashes;
-- identical files across packages and versions share one row, and an update writes only what changed.
CREATE TABLE "module_package_files" (
	"hash" text PRIMARY KEY NOT NULL,
	"content" "bytea" NOT NULL,
	"size" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
