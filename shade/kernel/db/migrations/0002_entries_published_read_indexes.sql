-- Indexes for published reads (read and publish speed RP1, 17 November 2026): a published read joins the versions
-- table on the main table's published_version_id, so that column gets a unique index where it is set (a version is
-- one entry's published one). The forms have no indexed fields, so their versions table gets no other index.
CREATE UNIQUE INDEX "forms_published_version_unique" ON "forms" USING btree ("published_version_id") WHERE "forms"."published_version_id" is not null;