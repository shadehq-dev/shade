-- The own-site switch goes (decision 0047): an instance that had its own site previews on the Site URL, as before;
-- one without gets no Preview address. The switch itself is removed from the settings.
UPDATE "settings"
SET "values" = ("values" - 'ownSite') || jsonb_build_object(
  'previewUrl',
  CASE WHEN COALESCE(("values" ->> 'ownSite')::boolean, true) THEN "values" -> 'siteUrl' ELSE 'null'::jsonb END
)
WHERE NOT ("values" ? 'previewUrl');
