-- An index on public_paths.path (performance review, 14 November 2026): `isSitePath`, which the analytics plugin asks on
-- every hit, read every stored address (a sequential scan of 10,000 rows, 0.5 ms, growing with the site).
CREATE INDEX "public_paths_path_idx" ON "public_paths" USING btree ("path");
