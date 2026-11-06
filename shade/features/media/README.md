# Media

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Media](https://docs.shadehq.dev/guide/content/media) in the docs is made of in the code, and its tests.

## Code

- **Feature folder** `shade/features/media/`:
  - `shared/media.ts`: accepted types, size limits (`MAX_SVG_BYTES`), variant widths, the SVG policy (`SVG_CSP`) and
    refusal reasons (`SVG_REFUSALS`), `Media`, `MediaListQuery`, `UpdateMediaInput`, `MediaUsage`.
  - `server/svg.ts`: `checkSvg`, the strict XML reader an SVG upload passes (refused, never rewritten), against the
    allow-list of SVG elements and attributes in `@shadestack/tree/svg` (`packages/tree/src/svg.ts`, beside the HTML
    allow-list of element nodes); `looksLikeXml`, which keeps SVG and other XML away from sharp.
  - `server/media.ts`: `listMedia`, `getMedia`, `uploadMedia` (images and, via `uploadDocument`, PDFs, fonts and
    checked SVGs, refused by key `media.errors.svg.<reason>` with the name and line),
    `updateMedia`, `getMediaUsage`, `deleteMedia`.
  - `server/images.ts`: sharp (`readImageInfo`, `stripMetadata`, `createVariants`); never given an SVG.
  - `server/files/`: the `files` port's drivers (`FilesDriver`: `put`, `get`, `delete`, `exists`, `url`; was
    `StorageDriver` in `storage/`), `local.ts`, `s3.ts` (which imports the AWS SDK on its first call, not with core),
    on the service context as `ctx.files`. The driver is chosen
    in `apps/api/src/bootstrap/files.ts`, used by `runtime.ts`; config in
    `apps/api/src/config.ts`.
  - `server/media.sql.ts`: tables `media` (file name, storage key, mime, size, width, height, alt, focal,
    variants as jsonb, created by/at) and `media_locales` (alt text per language, deleted with the item).
  - `admin/`: `pages/media.vue`, `components/MediaDetailSlideover.vue`, `MediaFocalPointPicker.vue`,
    `MediaPicker.vue`, `composables/useMedia.ts` (cache, per-file upload, `thumbnailUrl`).
  - The responsive image is `packages/astro/src/site/Image.astro` in `@shadestack/astro` (`@shadestack/astro/site`).
- **Usage lookup**: `findMediaUsers` from the references registry (`shade/features/references`, decision 0004),
  answered by entries for every collection (`shade/features/entries/server/refs.ts`) (also `altTextIssues` and
  `missingReferenceIssues` for publishing); trees are scanned by `findMediaReferences`
  (`shade/fields/references.ts`).
- **Fields**: `shade/fields/image` and `shade/fields/file` store `{ mediaId }` in a `<name>_id` column referencing
  `media`; a tree's images hold `{ mediaId }` in their `src`.
- **API** (`apps/api/src/http/controllers/media.ts`, mounted at `/api/media`):
  - `GET /api/media` (`page`, `perPage`, `search`, `mime` exact or `image/*`, `missingAlt`: in any site language)
  - `POST /api/media` multipart, one or more parts named `file`; returns the created items (201)
  - `GET /api/media/:id`, `PATCH /api/media/:id`, `DELETE /api/media/:id` (204, 409 when used)
  - `GET /api/media/:id/usage`
  - `GET /api/v1/content/media?ids=…&locale=…` (read token, max 100 ids; `getPublicMedia` in
    `shade/features/publishing/server/public.ts`)
  - `GET /uploads/*` (local driver only; `apps/api/src/http/controllers/uploads.ts`; SVGs with `SVG_CSP`)
- **Audit** actions `media.upload`, `media.update` (with alt before/after), `media.delete`. **Hook**
  `onMediaUpload` runs after an upload is committed. Updates may call `ctx.rebuild.request`.
- **MCP tools**: `search_media`, `list_media_without_alt_text`, `set_alt_text`.
- **Site build**: `packages/astro/src/integrations/static-media.ts`, registered by `shade()` from `@shadestack/astro/integration` in `site/astro.config.mjs`.

## Tests

- `shade/features/media/server/media.test.ts` (Postgres integration): upload with sniffed type, stripped metadata
  and variants; refusal of disallowed files whatever they claim; PDFs as documents; list filters; AI may only
  change alt text; alt text per language; usage (fields, trees, settings, published-only), delete guard and
  rebuild on live changes; delete removes every stored file.
- `shade/features/media/server/svg.test.ts`: the SVG corpus: Figma, Illustrator (current and legacy), Sketch and a
  hand-written logo pass with their sizes; over a hundred hostile files are refused for their reason (scripts in any
  case or prefix, event attributes, foreignObject, embedded documents, outside links, `url()` and `@import`,
  `javascript:` and `data:` however written, animations of links and events, DOCTYPE, XXE and billion laughs,
  processing instructions, UTF-16 and other encodings, malformed XML, CDATA and entity tricks, other namespaces,
  CSS escapes, sizes); every reason has an English and a Dutch text; sharp never reads an SVG.
- `apps/api/src/http/controllers/uploads.test.ts`: `/uploads` serves an SVG with `SVG_CSP` and `nosniff`, keeps the
  other kinds' headers and serves no other files.
- `shade/features/media/server/images.test.ts`: type sniffing and EXIF orientation, non-images, metadata
  stripping, GIF animation kept, variants without upscaling.
- `shade/features/media/server/files/local.test.ts`: key safety (path traversal), write/read/delete, tidy
  folders, URLs.
- `shade/features/media/server/files/s3.test.ts`: against an in-memory S3 (signing, path-style and
  virtual-host addressing, prefix, cache header, errors without credentials); against a real server when
  `SHADE_TEST_S3_ENDPOINT` is set (not in CI).
- `packages/astro/src/integrations/static-media.test.ts`: copies each referenced file once and rewrites references;
  a missing file fails the build.
- `shade/features/media/server/media.test.ts`: alt text per language.
- `e2e/tests/media.spec.ts` (Playwright): upload an image and set alt text in two languages; upload a PDF,
  filter on *Documents (PDF)* and see it kept as a document.
- `media.test.ts` also: *Missing alt text* counts a missing translation; a file the storage would not delete is
  remembered and deleted by `deleteOrphanedFiles` once the storage works again.
- `collections.test.ts` (Postgres): a PDF in an image field or as a tree's image is
  refused.
- `packages/astro/src/integrations/static-media.test.ts`: files kept from an earlier build (`cacheDir`) are copied, not
  downloaded again.
- `e2e/tests/media.spec.ts` also: the upload text, and a PDF's details without image facts; the list view and sort
  (remembered after a reload), replacing a file (same id and alt text, new storage key) and cropping it.
- `e2e/tests/media.spec.ts` also: a save whose answer is held back (`page.route`) until after *Close* leaves the
  panel closed and updates the tile (`onUpdated` in `pages/media.vue` only refreshes the panel while it still shows
  that item).
- `media.test.ts` also: an SVG stored byte for byte with its size, no variants, alt text needed, never cropped,
  replaced by a photo and back; a hostile one refused by key with its name and line, nothing stored. `s3.test.ts`: an
  SVG gets `Content-Disposition: attachment`. `packages/astro/src/static-host/files.test.ts`: `_headers` gives
  `/media/*.svg` the SVG policy.
- `e2e/tests/media.spec.ts` also: an SVG uploaded and shown as an image, filtered with *SVG images*, no *Crop*,
  served with its policy; a hostile one refused with its reason.
- `media.test.ts` also: replacing in place (same id, alt and focal point, old files gone; no PDF for an image, not
  for AI users), cropping (focal point reset, refused outside the image or too small), sorting.
