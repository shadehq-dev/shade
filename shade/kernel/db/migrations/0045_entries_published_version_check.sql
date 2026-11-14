-- A published entry has its published version (state machines audit, 12 November 2026): the check
-- `forms_published_version` refuses a published form without `published_version_id`; every collection table with
-- drafts gets the same check from the generator (`publishedVersionCheck`).
ALTER TABLE "forms" ADD CONSTRAINT "forms_published_version" CHECK ("forms"."status" <> 'published' or "forms"."published_version_id" is not null);