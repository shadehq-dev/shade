-- Pages are a collection like any other (cleanup step 4): `pages.create|update|publish|delete` become
-- `collections.pages.*`, and `pages.read`, which also let roles read the site's shared parts, becomes `site.read`
-- plus `collections.pages.read`. Custom roles keep what they could do.
UPDATE "custom_roles" AS role
SET "actions" = (
  SELECT coalesce(jsonb_agg(DISTINCT renamed ORDER BY renamed), '[]'::jsonb)
  FROM jsonb_array_elements_text(role."actions") AS old(action)
  CROSS JOIN LATERAL unnest(CASE old.action
    WHEN 'pages.read' THEN ARRAY['site.read', 'collections.pages.read']
    WHEN 'pages.create' THEN ARRAY['collections.pages.create']
    WHEN 'pages.update' THEN ARRAY['collections.pages.update']
    WHEN 'pages.publish' THEN ARRAY['collections.pages.publish']
    WHEN 'pages.delete' THEN ARRAY['collections.pages.delete']
    ELSE ARRAY[old.action]
  END) AS renamed
)
WHERE role."actions" ?| ARRAY['pages.read', 'pages.create', 'pages.update', 'pages.publish', 'pages.delete'];
