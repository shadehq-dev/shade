# Media

Where this part of SHADE lives in the code and which tests cover it. Keep it true in the same pull request as the
code it describes.

What [Media](https://docs.shadehq.dev/guide/content/media) in the docs is made of in the code, and its tests.

## Code

- **Permissions** (decision 0019 point 1.3): `shared/permissions.ts` declares the media module’s actions `media.*` with
  their default grants, the system’s `media.read` and the step `media.edit` (`defineModulePermissions`), gathered in
  `shade/exports/permissions.ts`.
- **The modules' cache** (`../cache/README.md`): an upload, update, replace, crop, trash or restore clears its `media` tag
  after it committed.
- **Feature folder** `shade/modules/media/media/`:
  - `shared/media.ts`: accepted types (images, PDF, WOFF2, video, audio, captions; `uploadAccept` for a file input),
    size limits (`maxUploadBytes`, `MAX_SVG_BYTES`), variant widths, the SVG policy (`SVG_CSP`) and
    refusal reasons (`SVG_REFUSALS`), `Media`, `MediaListQuery`, `UpdateMediaInput`, `MediaUsage`.
  - `server/svg.ts`: `checkSvg`, the strict XML reader an SVG upload passes (refused, never rewritten), against the
    allow-list of SVG elements and attributes in `@shadestack/svg` (`packages/svg/src/index.ts`, a package of its
    own without dependencies); `looksLikeXml`, which keeps SVG and other XML away from sharp.
  - `server/directory.ts`: `mediaBriefsOf(db, ids)` (name, type and alt text by id, for the entries' checks; decision 0003 point 20.2).
  - `server/media.ts`: `listMedia`, `getMedia`, `uploadMedia` (images and, via `uploadDocument`, PDFs, fonts, video,
    audio, captions and checked SVGs, refused by key `media.errors.svg.<reason>` with the name and line),
    `updateMedia`, `getMediaUsage`; `findMediaTypes(db, ids)` (each file's type, without permission:
    for a module's json field check, which holds for whoever saves; the website module's images).
  - `server/trash.ts`: the library's part of the trash (decision 0008 point 14): `deleteMedia` (to the trash: the row
    locked `FOR UPDATE`, refused while something outside the trash uses it, files kept), `restoreMedia`, `purgeMedia`
    (refused while anything uses it, entries in the trash included; then its files), `trashedMedia` (for the Trash
    screen, entries' `listTrash`) and `purgeExpiredMedia` (retention's `trash` kind: files through `media_orphans`; at most 500 per hourly run, the oldest first).
    `server/rows.ts` holds what both read: `findRow` (the library's or the trash's), `usageOf` (`{ trashed }`) and
    `deleteOrRemember`. Every read but the trash's leaves trashed items out: `listMedia`, `getMedia`, `findMediaTypes`,
    `mediaBriefsOf` (so a reference to one is missing), the public reads and the export; `mediaStorageKeys` and the
    storage count keep them.
  - `server/images.ts`: sharp (`readImageInfo`, `stripMetadata`, `createVariants`); never given an uploaded SVG.
    `svgToPng` (the SDK's, experimental) draws a module's own SVG as a PNG, only after it passes `checkSvg`.
  - `server/sniff.ts`: video (MP4, WebM), audio (MP3) and captions (WebVTT) by their signature (`sniffPlayable`),
    checked before anything else: kept as uploaded, metadata and all (decision 0008, 7 November 2026).
  - `server/files/`: the `files` port's drivers (`FilesDriver`: `put`, `get`, `delete`, `exists`, `url`; was
    `StorageDriver` in `storage/`), `local.ts`, `s3.ts` (each request, its three attempts as one call, through the circuit breaker of decision 0018 point 13 (`shade/kernel/breaker.ts`, `throughBreaker`) of its `owner`, `media` or `backups`; its four calls with `fetch`, signed by `s3-signing.ts`: Signature Version 4 with `node:crypto`, decision 0008 point 13; `pnpm s3:check` runs it against a real bucket), `s3-objects.ts` (`createS3Objects`: a stream of any length put as one PUT or a multipart upload, aborted when a part or the stream fails, and listing, for backups, decisions 0007 point 9 and 0008 point 13),
    on the service context as `ctx.files`. The driver is chosen
    in `apps/api/src/bootstrap/files.ts`, used by `runtime.ts`; config in
    `apps/api/src/config.ts`. S3-compatible services: AWS, Scaleway, Hetzner, Cloudflare R2, MinIO, RustFS; what a
    provider needs (a region name, path-style addressing) is set through `STORAGE_S3_*`, static keys only (the AWS SDK's
    credential chain is not rebuilt). The config refuses an endpoint whose path ends in the bucket
    (`STORAGE_S3_ENDPOINT` and `STORAGE_S3_BUCKET`, `SHADE_BACKUP_S3_ENDPOINT` and the bucket in `SHADE_BACKUP_URL`), as
    the address R2 shows for a bucket does: the client adds the bucket itself, so every object would answer
    `404 NoSuchKey`. The doctor's env check reports it the same way.
  - **The S3 client** (decision 0008 point 13; `@aws-sdk/client-s3` is gone from `shade/package.json` and the lockfile):
    - `s3.ts`: `createS3Files` on `createS3Requester`, with the options `bucket`, `region`, `endpoint`,
      `forcePathStyle`, the keys, `publicBaseUrl`, `prefix` and an injected `fetch` for tests. `s3-signing.ts`
      (`signS3Request`, `uriEncode`, naming the specification it follows): the canonical request, the string to sign,
      the derived signing key and the `Authorization` header, with `x-amz-content-sha256` the SHA-256 of the body; no
      other checksum headers.
    - PUT, GET, DELETE and HEAD; AWS addressed by its region; `Cache-Control` on upload. A missing key is `null` from
      `get`, `false` from `exists` and fine for `delete`. 30 seconds an attempt, an upload 30 seconds plus a second per
      MB, at most 5 minutes (`putTimeoutMs`); at most three attempts, again only after a network error, a 5xx or a 429,
      with a short backoff. `checkKey` refuses absolute paths, backslashes, empty keys and `.` and `..` segments.
    - Errors carry the action, the key, the HTTP status and S3's code, read from the error body's `<Code>` with a
      pattern (no XML parser); a HEAD answer has no body, so its errors have the status only.
    - `s3-objects.ts` (`createS3Objects`, `S3Objects`): `put(key, stream, { contentType?, signal? })` takes any
      `AsyncIterable<Uint8Array>`; a stream that fits one part (`partSize`, 16 MiB by default, at least S3's 5 MiB) is
      one PUT, a longer one a multipart upload (`POST ?uploads`, one `PUT ?partNumber&uploadId` per part, `POST
      ?uploadId` with the parts and their ETags; an `<Error>` in a 200 answer counts as failed). Parts go one after the
      other, at most two in memory, at most 10,000 parts (160 GB with the default). A part is sent again from its buffer
      on a retry; a part that fails for good, a stream that throws or an aborted `signal` sends `DELETE ?uploadId` and
      throws the original error. `list(prefix)` pages through ListObjectsV2 (continuation tokens; keys, sizes and times
      read with patterns, entities decoded); `getStream(key)` reads an object as a stream. A part gets 5 minutes, a
      stream being read 6 hours.
  - `server/media.sql.ts`: tables `media` (file name, storage key, mime, size, width, height, alt, focal,
    variants as jsonb, created by/at, `deleted_at`/`deleted_by` while in the trash) and `media_locales` (alt text per language, deleted with the item).
  - `admin/`: `pages/media.vue`, `components/MediaDetailSlideover.vue`, `MediaFocalPointPicker.vue`,
    `MediaPicker.vue`, `MediaThumb.vue` (the preview per kind in the grid, list, picker and details: image on a
    checkerboard, a video's frame or player, a font's sample, an icon), `composables/useMedia.ts` (cache, per-file upload, `thumbnailUrl`),
    `utils/media-library.ts` (the library's views and tile sizes, `MEDIA_VIEWS` and `MEDIA_TILE_SIZES`, remembered
    per browser by `readMediaPreference` and `writeMediaPreference` under `shade-media-view` and
    `shade-media-tile-size`). Tiles in the library and the picker, and the list's thumbnails, show the whole image
    (`object-contain` on the tile's background), never a crop; the focal point is shown where crops are: the detail
    panel's previews and the image field.
  - The responsive image is shade-frontend's `packages/astro/src/site/Image.astro` in `@shadestack/astro` (`@shadestack/astro/site`).
- **Usage lookup**: `findMediaUsers` from the references registry (`shade/modules/content/references`, decision 0003),
  answered by entries for every collection (`shade/modules/content/entries/server/refs.ts`) (also `altTextIssues`, in `alt-text.ts`, and
  `missingReferenceIssues` for publishing); trees are scanned by `findMediaReferences`
  (`shade/modules/content/fields/references.ts`).
- **Fields**: `shade/modules/content/fields/image` and `shade/modules/content/fields/file` store `{ mediaId }` in a `<name>_id` column referencing
  `media`; a tree's images hold `{ mediaId }` in their `src`.
- **API** (`apps/api/src/http/controllers/media.ts`, mounted at `/api/media`):
  - `GET /api/media` (`page`, `perPage`, `search`, `mime` exact or `image/*`, `missingAlt`: in any site language)
  - `POST /api/media` multipart, one or more parts named `file`; returns the created items (201)
  - `GET /api/media/:id`, `PATCH /api/media/:id`, `DELETE /api/media/:id` (204, 409 when used)
  - `GET /api/media/:id/usage`
  - `GET /api/v1/content/media?ids=…&locale=…` (read token, max 100 ids; `getPublicMedia` in
    `shade/modules/delivery/content-delivery/server/public.ts`)
  - `GET /uploads/*` (local driver only; `apps/api/src/http/middleware/uploads.ts`; SVGs with `SVG_CSP`)
- **Audit** actions `media.upload`, `media.update` (with alt before/after), `media.trash`, `media.untrash`,
  `media.purge`. **Event**
  `media.file.uploaded`, written with the upload, which a module hears in `on` (decision 0014: a durable subscription,
  as the module; its full view reads the item, `media: null` once it is gone). Updates may call `ctx.rebuild.request`.
- **Deleted files** (`server/deleted-files.ts`): `mediaFilesDeleted(ctx, keys)` writes `media.file.deleted` (data and
  external view `{ url }`) for each stored file deleted, never throwing; the purge hears it (decision 0014).
- **MCP tools**: `search_media`, `list_media_without_alt_text`, `set_alt_text`.
- **Site build**: shade-frontend's `packages/astro/src/integrations/static-media.ts`, registered by `shade()` from `@shadestack/astro/integration` in `site/astro.config.mjs`.
- Usage limits (decision 0004 point 15, `../limits/README.md`): `server/limit-counts.ts` counts originals and variants toward storage; an upload, a replacement or a crop past it is refused (a replacement only for what it grows by), and the team's uploads also at the database limit (`assertTeamRoom`).
- **An instance's export** (decision 0007 point 11): `server/export.ts`, `exportedMedia(db, defaultLanguage)`: each original's details (an allow-list: no variants, storage key or focal point) with the key its file is read by, alt text by language. No actor: `instance-export` checks first. Tested in `shade/test/features/instance-export/server/export.test.ts`.
- **A content export's import** (decision 0007 point 11.12): `importMedia` in `server/media.ts`, an item's original through every check of an upload (`storeUpload`, which `uploadMedia` is), its id, name and time kept, then its alt text per language. Permission `media.upload`. Tested in `shade/test/features/instance-export/server/import.test.ts`.

## Tests

- Decision 0018 point 13: `shade/test/modules/media/media/server/files/s3.test.ts` (three attempts count as one failure; open, it
  calls no more; backups keep a breaker of their own).

- `shade/test/modules/media/media/server/media.test.ts` (Postgres integration): upload with sniffed type, stripped metadata
  and variants; refusal of disallowed files whatever they claim; PDFs as documents; list filters; AI may only
  change alt text; alt text per language; usage (fields, trees, settings, published-only), delete guard and
  rebuild on live changes; delete moves to the trash with the files, and deleting forever removes every stored file,
  and only that makes room under the storage limit; a replace racing a delete or another replace, a replace
  whose old files the storage keeps (in `media_orphans`), a replace past the storage limit, the half of an odd-width
  image, an animated WebP refused, public media by an upper-case id, a cleaned rename, and a delete waiting for a save
  that holds the item.
- `shade/test/modules/media/media/server/svg.test.ts`: the SVG corpus: Figma, Illustrator (current and legacy), Sketch and a
  hand-written logo pass with their sizes; over a hundred hostile files are refused for their reason (scripts in any
  case or prefix, event attributes, foreignObject, embedded documents, outside links, `url()` and `@import`,
  `javascript:` and `data:` however written, animations of links, events and other animations' controls, nested
  animations, DOCTYPE, XXE and billion laughs, processing instructions, UTF-16 and other encodings, malformed XML, CDATA and entity tricks, other namespaces,
  CSS escapes, sizes); every reason has an English and a Dutch text; sharp never reads an SVG.
- `apps/api/test/http/middleware/uploads.test.ts`: `/uploads` serves an SVG with `SVG_CSP` and `nosniff`, keeps the
  other kinds' headers and serves no other files.
- `shade/test/modules/media/media/server/images.test.ts`: type sniffing and EXIF orientation, non-images, metadata
  stripping, GIF animation kept, variants without upscaling; `svgToPng` at the size asked, refusing an SVG the
  upload check refuses and a size out of range.
- `shade/test/modules/media/media/server/files/local.test.ts`: key safety (path traversal), write/read/delete, tidy
  folders, URLs.
- `shade/test/modules/media/media/server/files/s3.test.ts`: the signer against AWS's published Signature Version 4 example
  for S3 (GET Object with a range), to the byte; against an in-memory S3 that checks each request's signature with the
  signer's own maths (path-style and virtual-host addressing, prefix, cache header, retries, errors without
  credentials); against a real server when `SHADE_TEST_S3_ENDPOINT` (with `SHADE_TEST_S3_ACCESS_KEY_ID` and
  `SHADE_TEST_S3_SECRET_ACCESS_KEY`) is set, making its own bucket with a signed `PUT`: meant for RustFS
  (`rustfs/rustfs`, Apache 2.0), since MinIO no longer publishes a public image. CI runs the unit tests only.
- `pnpm s3:check` (`scripts/s3-check.ts`), by hand with the `STORAGE_S3_*` settings: puts, reads, checks and deletes one
  object under `shade-s3-check/`, streams 11 MiB as three parts and tries a refused signature.
- shade-frontend's `packages/astro/test/integrations/static-media.test.ts`: copies each referenced file once and rewrites references;
  a missing file fails the build.
- `e2e/tests/media.spec.ts` (Playwright): upload an image and set alt text in two languages; upload a PDF,
  filter on *Documents (PDF)* and see it kept as a document.
- `media.test.ts` also: *Missing alt text* counts a missing translation; a file the storage would not delete is
  remembered and deleted by `deleteOrphanedFiles` once the storage works again.
- `collections.test.ts` (Postgres): a PDF in an image field or as a tree's image is
  refused.
- shade-frontend's `packages/astro/test/integrations/static-media.test.ts`: files kept from an earlier build (`cacheDir`) are copied, not
  downloaded again.
- `e2e/tests/media.spec.ts` also: the upload text, and a PDF's details without image facts; the list view and sort
  (remembered after a reload), replacing a file (same id and alt text, new storage key) and cropping it.
- `e2e/tests/media.spec.ts` also: a save whose answer is held back (`page.route`) until after *Close* leaves the
  panel closed and updates the tile (`onUpdated` in `pages/media.vue` only refreshes the panel while it still shows
  that item).
- `media.test.ts` also: an SVG stored byte for byte with its size, no variants, alt text needed, never cropped,
  replaced by a photo and back; a hostile one refused by key with its name and line, nothing stored. `s3.test.ts`: an
  SVG gets `Content-Disposition: attachment`. shade-frontend's `packages/astro/test/static-host/files.test.ts`: `_headers` gives
  `/media/*.svg` the SVG policy.
- `shade/test/modules/media/media/admin/utils/media-library.test.ts`: a remembered view or tile size is read back;
  nothing stored, an unknown value or blocked storage gives the default.
- `e2e/tests/media.spec.ts` also: a wide SVG logo's tile shows it whole (`object-fit: contain`); the tile sizes
  (*Small*, *Medium*, *Large tiles*, a labelled group of pressed buttons) change the grid's columns, work from the
  keyboard, are remembered after a reload and are hidden in the list.
- `e2e/tests/media.spec.ts` also: an SVG uploaded and shown as an image, filtered with *SVG images*, no *Crop*,
  served with its policy; a hostile one refused with its reason.
- `media.test.ts` also: replacing in place (same id, alt and focal point, old files gone; no PDF for an image, not
  for AI team members), cropping (focal point reset, refused outside the image or too small), sorting; video, audio and
  captions kept byte for byte, by signature whatever they claim, video up to 100 MB and captions up to 20 MB, each
  replaced only by its own kind. `sniff.test.ts`: the signatures (MP4 video brands, WebM's DocType, MP3's ID3 tag or
  frame header, WebVTT's header and UTF-8). `collections.test.ts`: a tree's video, poster and captions of the wrong
  kind refused.

## Behaviour in detail

Facts the guide used to give, kept here for developers.

- Permissions: the `ai` limit (alt text only) is the step `media.edit` (class `never-ai`, declared in `shared/permissions.ts`), asked with `can()` in
  `updateMedia`, `replaceMedia` and `cropMedia`; `updateMedia` refuses with FORBIDDEN rather than
  ignoring a focal point or name, and with CONFLICT `media.errors.liveAltText` on an image published content uses
  (checked with the item locked, so a publish under way is waited for); `media.upload` and `media.delete` are class `never-ai`, so the AI's
  ceiling refuses them; the read-scope API token used by site builds reads media
  (`getPublicMedia` needs `media.read`). The admin's media screen is route `/media`, shown with `media.read`; the
  upload area needs `media.upload`; the detail panel sends only changed fields; the picker is `MediaPicker.vue`, used
  by `FieldImage` and `FieldFile`; texts in `shade/modules/media/media/admin/locales/{en,nl}.json`.
- Upload rules: `MAX_UPLOAD_BYTES` 20 MB per file, video and audio `MAX_PLAYABLE_UPLOAD_BYTES` 100 MB, a request up
  to 200 MB in total; type sniffing: MP4 an `ftyp` box at offset 4 with a video brand (not audio-only `M4A ` or
  QuickTime), WebM an EBML header with the
  DocType `webm`, MP3 an ID3 tag or a Layer III frame header, WebVTT UTF-8 text starting with `WEBVTT` (after an
  optional byte order mark), SVG is a text file
  starting with `<`, PDF a file whose first 1024 bytes contain `%PDF-`, WOFF2 a file starting with `wOF2`. Video,
  audio and captions keep their metadata (the upload screen says so); `/uploads` serves video and audio without a
  content policy (the browser's player needs none to be blocked) and captions as `text/vtt` with `nosniff`,
  `default-src 'none'` and CORS (a video's captions in the site's /preview). Stored key
  `media/<yyyy>/<mm>/<uuid>.<ext>` (extension from the detected type); variants
  `media/<yyyy>/<mm>/<uuid>-<width>.<format>`; EXIF, XMP and IPTC metadata stripped, EXIF orientation applied.
  Translations of alt text in unknown languages → VALIDATION. Replacing and cropping: `replaceMedia`, `cropMedia`,
  `POST /api/media/:id/replace` and `/crop` (`media.update`, never the ai role); new files stored under new keys so no
  cache serves the old one; a crop is given as fractions of the image (its edges rounded, so a part reaching the
  image's edge always fits; `cropOutside` past it, `cropTooSmall` under 10 pixels a side), and refused for an
  animated image of any format; audited as `media.update`. The swap re-reads the item locked: deleted meanwhile is
  NOT_FOUND, its file changed by another replace or crop meanwhile is CONFLICT (`changedMeanwhile`), and the new files
  are removed then. Old files, and new ones of a swap or upload that failed, go through `deleteOrRemember`: what the
  storage would not delete is kept in `media_orphans`. A rename is cleaned as an upload's name is. A save holds the
  media it references (`mediaBriefsOf`, `FOR KEY SHARE`), so a delete waits for it and then sees the use. On S3 an
  upload attempt gets 30 seconds plus a second per MB (`putTimeoutMs`, at most 5 minutes). Sorting `sort`:
  `-createdAt` (default), `createdAt`, `filename`, `-filename`, `-size`, `size`; anything else VALIDATION. PDFs stored
  with dimensions 0 × 0. A font the theme uses is a usage at location `webFonts.<family>`; usage locations are field
  paths (`seo.image`, `content`).
- Delete: an item in use → CONFLICT; "used" covers image/file fields and trees of any collection's working copy or
  published version, the default social image in settings, and theme web fonts. It goes to the trash; deleted forever
  (an entry in the trash using it → CONFLICT, named "(in the trash)"), the database row goes first, then the
  original and all variants are removed from storage; a file the storage would not delete is remembered in
  `media_orphans` and retried hourly by the core job `media.orphans` (`deleteOrphanedFiles`).
- SVG check details (`checkSvg`): XML parse against an allow-list; refuses `<script>` and event attributes (`onload`,
  `onclick`, any case); `<foreignObject>`, `<iframe>`, `<embed>`, `<object>`; `href`/`xlink:href` other than `#part` of
  the same file, `url()` to another address, `<use>` of another file, `@import`; `javascript:` and `data:` addresses
  however written, except a PNG, JPEG or WebP `data:` picture in an `<image>` (its first bytes must be that kind of
  picture); animations (`<animate>`, `<set>`…) of a link, an event attribute or anything off the list; DOCTYPE and
  ENTITY declarations and processing instructions other than the XML declaration; other namespaces; in CSS escapes
  (`\`) and at-rules other than `@media` and `@keyframes`; malformed XML, non-UTF-8, over 5 MB, no pixel width and
  height or `viewBox`. Dimensions from width and height or `viewBox`. Served with `Content-Security-Policy: default-src
  'none'; style-src 'unsafe-inline'; img-src data:; sandbox` and `X-Content-Type-Options: nosniff` on `/uploads` (local
  storage), the site's Caddy, and the `_headers` the site build writes for Cloudflare Pages and Netlify
  (`/media/*.svg`); on S3 an SVG is stored with `Content-Disposition: attachment`.
- On the site: images are rendered by `@shadestack/render` as a `<picture>` with a source per generated format, a
  `srcset` of every generated width and the original as the `<img>` with width and height; header, footer and settings
  images use shade-frontend's `packages/astro/src/site/Image.astro`. SVGs only as `<img>` or CSS background. The `staticMedia`
  integration (shade-frontend's `packages/astro/src/integrations/static-media.ts`, `copyMediaIntoBuild`) finds every URL starting with
  the media base URL in the built HTML, XML, JSON, CSS and text files, downloads each once (6 at a time, 2 retries)
  into `/media/<key>` and rewrites references; a missing file fails the build. Keys are random and never rewritten, so
  the site runner keeps a media cache between builds (`<builds>/media-cache`, `SITE_MEDIA_CACHE`) and a rebuild
  downloads only new files. The `/preview` server loads media straight from SHADE's URLs.
