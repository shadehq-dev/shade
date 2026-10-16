-- Pages are a collection like any other (cleanup step 4): a page's schedule targets it as an entry of `pages`.
UPDATE "scheduled_publications" SET "target_type" = 'entry', "collection" = 'pages' WHERE "target_type" = 'page';
