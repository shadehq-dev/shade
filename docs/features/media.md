# Media

The media library holds every image, document (PDF) and web font (WOFF2) the website uses. Editors upload files once and pick
them in pages, collections and settings. The CMS makes resized copies of images and removes hidden location data.
When the site is built, the files are copied into the static website. Files are stored on the server's disk or
in an S3-compatible bucket, whichever the instance is set up for.

## What users can do

**Editors and admins**
- Upload one or more files by dropping them on the library or choosing them: JPEG, PNG, WebP, AVIF, GIF and PDF,
  up to 20 MB each.
- Browse the library as a grid of tiles, newest first, 48 per page. Search by name or alt text. Filter by type
  (*All types*, *Images*, *GIFs*, *Documents (PDF)*) and by *Missing alt text*; sort it (newest or oldest first,
  name A–Z or Z–A, largest or smallest first) and show it as a grid or a list (remembered in the browser).
- Open an item in a side panel to:
  - write its **alt text** (the description for people who can't see the image), and alt text for each of the
    site's other languages;
  - set the **focal point**: the part of the image that stays visible when the site crops it;
  - **replace its file** with a new one of the same kind (an image for an image, a PDF for a PDF): everything that
    uses it shows the new file, with the same alt texts and focal point;
  - **crop** an image to a part of it (not GIFs): everything that uses it shows the cropped image, and the focal
    point is reset;
  - rename it (the name is only shown in the library);
  - see its size, type, number of generated sizes and upload time, and open the original;
  - see **where it is used**, with links to that content;
  - delete it, if it is not used anywhere.
- Choose an image or a document in an image field, a file field or a block, and upload new files from that
  picker. When the chosen image has no alt text, the picker asks for it before using it.

**AI users** (through MCP)
- Search the library, list images without alt text, and set alt text. Nothing else.

**Visitors**
- See images in the size and format their browser handles best, cropped around the focal point.
- Download documents placed with the Download block.

## Who may do it

| Action | Permission | Roles |
| --- | --- | --- |
| See the library, usage, pick media | `media.read` | admin, editor, ai |
| Upload | `media.upload` | admin, editor |
| Change alt text | `media.update` | admin, editor, ai (only images not used by published content) |
| Change focal point or name | `media.update` | admin, editor (ai: refused, alt text only) |
| Delete | `media.delete` | admin, editor |

Permissions are in `shade/platform/permissions.ts`. The limit for `ai` is enforced in `updateMedia`, which
refuses (FORBIDDEN) rather than silently ignoring a focal point or name. `media.upload` and `media.delete` are also
on the MCP block list (`MCP_FORBIDDEN_ACTIONS` in `shade/features/ai/server/mcp/tools.ts`). The read-scope API
token used by site builds also reads media (`getPublicMedia` needs `media.read`).

## In the admin

**Media** (sidebar entry *Media*, route `/media`, shortcut `g` `m`; also *Media library* on the dashboard).
Shown to users with `media.read`.

- Top bar: the item count, a search box (*Search filename or alt text…*), a type select and a *Missing alt text*
  checkbox. *Missing alt text* finds images without alt text in the default language or in any of the site's other
  languages (decision 0015: on the site a missing translation falls back to the default alt silently, so this is
  where editors find them).
- Upload area (only with `media.upload`): *Drop files here or click to choose*, with the hint *Images (JPEG, PNG,
  WebP, AVIF or GIF), PDF or web fonts (WOFF2) · up to 20 MB each · location data is removed from images*. Several uploads end with
  *Uploaded {count} files*. Each file is sent separately, so one bad file gets
  its own error toast and the others still upload. Afterwards a toast reminds: *Add alt text before publishing
  pages that use them.*
- Grid of tiles. Images show a thumbnail positioned on the focal point and a *No alt* badge when alt text is
  missing. Documents show a file icon and their name. Empty states: *No media yet* or *Nothing matches*.
- Or a list (*Show as a list* / *Show as a grid* in the toolbar, remembered in the browser): a small thumbnail, the
  name, a *No alt* badge, the dimensions (or *PDF*), the file size and the upload date. A *Sort* select next to it.

**Detail panel** (click a tile). The title is the file name.
- Images: the focal point picker. Click or drag on the image; arrow keys move the point by 1% (Shift: 10%);
  Escape or *Reset to centre* clears it. Three small previews show 1:1, 16:9 and 4:5 crops. Disabled for AI users.
- Images (not GIFs): **Crop** swaps the focal point picker for the cropper: drag over the image to draw the part to
  keep, or type it as *Left*, *Top*, *Width* and *Height* in percent; **Crop image** applies it ("Image cropped").
- Documents: an *Open the document* button instead of the image; no alt text fields.
- *Alt text* (max 300 characters), and *Alt text (&lt;language&gt;)* for every other site language. An empty
  translation means the default language's alt text is used.
- *Name*: display name only; the stored file keeps its key.
- Facts: *Size*, *Type* (with the number of generated sizes), *Uploaded*, *Original* (*Open in new tab*).
- *Used in*: each entry or the site settings, the field path (`seo.image`, `content`), and whether it is used
  in the *draft*, *live only*, or *live and draft*. Each title links to where it can be edited.
- Footer: *Delete* (with a confirm dialog: *The file and all its sizes are removed. This cannot be undone.*),
  *Replace file* (a file chooser for the same kind of file; "File replaced: everything that uses it shows the new
  one") and
  *Save* (only enabled when something changed; Ctrl/Cmd+S also saves). Only changed fields are sent.

**Media picker** (`MediaPicker.vue`), opened from fields:
- Image fields (`FieldImage`): title *Choose image*, shows only images; button *Use image*. The field shows a
  thumbnail and warnings *No alt text* or *Image no longer exists*.
- File fields (`FieldFile`) and the Download block: shows only PDFs; button *Use file*. The field shows the
  file name (a link to the file) and *Choose file* / *Change file*.
- Search, pagination (24 per page), an *Upload* button, double-click to choose. A selected image without alt
  text gets an alt text input; it is saved when the image is used (a warning, not a block: publishing enforces it).

All texts are in `shade/features/media/admin/locales/{en,nl}.json`; the admin is also available in Dutch.

## On the website

- **Images**: block components render images with `shade/features/media/site/Image.astro` (used by Hero, Cards,
  Section and the shop's product grid). It outputs a `<picture>` with AVIF and WebP sources listing every
  generated width, a `sizes` attribute, and the original as fallback `<img>` with width and height (no layout
  shift). With `fit="cover"` the image is cropped around the focal point. Alt text is in the page's language,
  falling back to the default language. The Hero block loads its image with `priority` (eager, high fetch priority).
- **Download block**: a PDF with a title, short description and link label, in a *Card* or *Link* variant. It
  shows "PDF" and the file size (kB or MB) and links with the `download` attribute.
- **Files are part of the site**: after the Astro build, the `staticMedia` integration
  (`apps/site/src/integrations/static-media.ts`) finds every URL starting with the media base URL in the built
  HTML, XML, JSON, CSS and text files, downloads each file once (6 at a time, 2 retries) into `/media/<key>`, and
  rewrites the references. Visitors never request the CMS. A missing file fails the build. See decision
  [0004](../decisions/0004-static-site-and-media.md).
- The `/preview` server is not rebuilt; drafts load media straight from the CMS URLs (editors only).

## Rules and limits

**Uploads**
- Maximum 20 MB per file (`MAX_UPLOAD_BYTES`). A request may hold several files, up to 200 MB in total.
- The type is recognised from the file's content, never from its name or the type the browser claims. Accepted:
  JPEG, PNG, WebP, AVIF, GIF, PDF (a file whose first 1024 bytes contain `%PDF-`) and WOFF2 (a file starting with
  `wOF2`). Anything else is refused with *Unsupported file type … use JPEG, PNG, WebP, AVIF, GIF, PDF or WOFF2*.
- SVG is deliberately not accepted: it can carry scripts and would be served from the CMS origin. HEIC is
  recognised but refused.
- Images above about 100 megapixels are refused (protection against "decompression bombs").
- File names are cleaned for display: folders and control characters removed, max 200 characters.
- The stored key is `media/<yyyy>/<mm>/<uuid>.<ext>`, with the extension from the detected type.

**Images**
- EXIF, XMP and IPTC metadata (GPS location, camera serial numbers) is removed before storing; colour profiles
  are kept. The EXIF orientation is applied, so portrait photos stay portrait.
- Variants: widths 320, 640, 960, 1280, 1920 and 2560 that are smaller than the original, plus the original
  width, each in AVIF and WebP. Images are never upscaled. Keys: `media/<yyyy>/<mm>/<uuid>-<width>.<format>`.
- Animated GIFs (and other multi-frame images) get no variants; the original is served, animation kept.
- Alt text: max 300 characters per language. Translations may only use the site's other languages (VALIDATION
  otherwise). An empty translation removes it.
- **Publishing**: a page or entry that uses an image without alt text (in the default language) cannot be
  published: *Image "…" needs alt text before publishing*. Referencing a media item that no longer exists is
  also refused.
- Changing alt text (any language) or the focal point of an item used in published content requests a site
  rebuild. Renaming does not.
- **Replacing and cropping** (`replaceMedia`, `cropMedia`, `POST /api/media/:id/replace` and `/crop`; `media.update`,
  never the ai role): the new file goes through the same checks as an upload (size, sniffed type, metadata
  stripped, variants made) and is stored under new keys, so no cache serves the old one; the old files are deleted
  after the change is saved. An image can only be replaced by an image and a PDF by a PDF ("Replace an image with an
  image"), so fields that take only one kind keep fitting. A crop is given as fractions of the image and must be
  inside it, at least 10 pixels a side. Both are audited (`media.update`, "Replaced the file of …" / "Cropped … to
  W × H") and request a rebuild when published content uses the item.
- **Sorting** (`sort`): `-createdAt` (default), `createdAt`, `filename`, `-filename`, `-size`, `size`; anything
  else is VALIDATION.

**Documents (PDF)**
- Stored as uploaded: no variants, no dimensions (stored as 0 × 0), no alt text, no focal point. The details panel
  shows only the file size (*… KB*) and the type (*application/pdf*).
- SVG is not accepted until it can be sanitised (`shared/media.ts`).
- The *Missing alt text* filter and the publishing alt text check skip documents.

**Web fonts (WOFF2)**
- Stored like documents: no variants, no dimensions, no alt text. The type filter has *Web fonts (WOFF2)*; the
  Theme screen's *Add a web font* opens the picker with fonts only (*Choose file*, *Use file*). A font is replaced
  only by a font ("Replace a font with a WOFF2 font").
- Only WOFF2: every current browser reads it and it is the smallest. Convert TTF or OTF files first.
- A font the theme uses counts as used (*Theme*, location `webFonts.<family>`), so it cannot be deleted.

**Deleting**
- An item that is used cannot be deleted (CONFLICT): *"…" is still used in About, … Remove it there first.*
  "Used" means: in an image or file field or inside a block tree of any collection's working copy or published
  version, as the default social image in the site settings, or as one of the theme's web fonts.
- Older versions in the history do not count; their reference becomes empty when the item is deleted.
- The database row goes first; then the original and all variants are removed from storage. A file the storage
  would not delete (unreachable) is remembered in `media_orphans` and retried hourly by the core job
  `media.orphans` (`deleteOrphanedFiles`) until it is gone: never a broken reference, and no file left for good.

**Kinds per field.** An image field (and a block's image setting) takes images only, a file field the types in its
`accept` (the Download block: PDF). The picker shows that kind, and the server refuses another on save: *This file
is not an image* / *This type of file is not allowed here*.

**Storage**
- `STORAGE_DRIVER=local` (default): files on disk under `STORAGE_LOCAL_ROOT` (a Docker volume in production),
  written atomically (temp file, then rename). Empty month folders are tidied on delete. Keys with `..`,
  backslashes, absolute paths or empty segments are refused.
- `STORAGE_DRIVER=s3`: any S3-compatible bucket via the official AWS SDK (decision
  [0022](../decisions/0022-s3-with-the-aws-sdk.md)). Settings `STORAGE_S3_BUCKET`, `_REGION`, `_ENDPOINT`,
  `_ACCESS_KEY_ID`, `_SECRET_ACCESS_KEY`, `_FORCE_PATH_STYLE`, `_PREFIX`. `.env.example` gives examples for
  Scaleway (`nl-ams`), Hetzner (`fsn1`), Cloudflare R2 and AWS. The app refuses to start when bucket, keys or
  `STORAGE_PUBLIC_BASE_URL` are missing. Objects get `Cache-Control: public, max-age=31536000, immutable`. Each
  call times out after 30 seconds; errors never contain credentials.
- **Public URLs**: `STORAGE_PUBLIC_BASE_URL`, or `${PUBLIC_URL}/uploads` when empty (local only). With the local
  driver the admin serves `/uploads/*` itself: only `jpg`, `jpeg`, `png`, `webp`, `avif`, `gif`, `pdf` and
  `woff2`, cached for a year, `nosniff`, a `default-src 'none'` CSP for images and fonts, and
  `Cross-Origin-Resource-Policy: cross-origin` so `/preview` can load them. Fonts also get
  `Access-Control-Allow-Origin: *`: browsers load a font from another origin only with CORS. With S3, give the
  bucket a CORS rule allowing `GET` from the site's origin, or the preview shows the fallback font (the published
  site serves its own copy and needs nothing). With S3, `/uploads` serves nothing. The `public` API role answers 404 on `/uploads`.
- The site build downloads from `SHADE_MEDIA_BASE_URL`, or `${SHADE_API_URL}/uploads` when empty. With S3 this
  must be set to the bucket's public URL.

**The site build** copies every referenced file into the static output (`copyMediaIntoBuild`,
`apps/site/src/integrations/static-media.ts`). Keys are random and never rewritten, so a file already copied is
never fetched again: the site runner keeps a media cache between builds (`<builds>/media-cache`, `SITE_MEDIA_CACHE`),
and a rebuild downloads only new files.

## For developers

- **Feature folder** `shade/features/media/`:
  - `shared/media.ts`: accepted types, size limit, variant widths, `Media`, `MediaListQuery`,
    `UpdateMediaInput`, `MediaUsage`.
  - `server/media.ts`: `listMedia`, `getMedia`, `uploadMedia` (images and, via `uploadDocument`, PDFs),
    `updateMedia`, `getMediaUsage`, `deleteMedia`.
  - `server/images.ts`: sharp (`readImageInfo`, `stripMetadata`, `createVariants`).
  - `server/storage/`: the `StorageDriver` interface (`put`, `get`, `delete`, `exists`, `url`), `local.ts`,
    `s3.ts`. The driver is chosen in `apps/admin/server/app/runtime.ts`; config in
    `apps/admin/server/app/config.ts`.
  - `server/media.sql.ts`: tables `media` (file name, storage key, mime, size, width, height, alt, focal,
    variants as jsonb, created by/at) and `media_locales` (alt text per language, deleted with the item).
  - `admin/`: `pages/media.vue`, `components/MediaDetailSlideover.vue`, `MediaFocalPointPicker.vue`,
    `MediaPicker.vue`, `composables/useMedia.ts` (cache, per-file upload, `thumbnailUrl`).
  - `site/Image.astro`: the responsive image, exported through `@shadecms/shade/site`.
- **Usage lookup**: `findMediaUsers` in `shade/features/entries/server/refs.ts` (also `altTextIssues` and
  `missingReferenceIssues` for publishing); block trees are scanned by `findMediaReferences`
  (`shade/fields/blocks/server.ts`).
- **Fields and blocks**: `shade/fields/image` and `shade/fields/file` store `{ mediaId }` in a `<name>_id`
  column referencing `media`. Download block: `shade/blocks/definitions/download.ts`,
  `shade/blocks/astro/blocks/Download.astro`.
- **API** (`apps/admin/server/app/routes/admin/media.ts`, mounted at `/api/media`):
  - `GET /api/media` (`page`, `perPage`, `search`, `mime` exact or `image/*`, `missingAlt`: in any site language)
  - `POST /api/media` multipart, one or more parts named `file`; returns the created items (201)
  - `GET /api/media/:id`, `PATCH /api/media/:id`, `DELETE /api/media/:id` (204, 409 when used)
  - `GET /api/media/:id/usage`
  - `GET /api/public/media?ids=…&locale=…` (read token, max 100 ids; `getPublicMedia` in
    `shade/features/publishing/server/public.ts`)
  - `GET /uploads/*` (local driver only; `apps/admin/server/app/routes/admin/uploads.ts`)
- **Audit** actions `media.upload`, `media.update` (with alt before/after), `media.delete`. **Hook**
  `onMediaUpload` runs after an upload is committed. Updates may call `ctx.deploy.request`.
- **MCP tools**: `search_media`, `list_media_without_alt_text`, `set_alt_text`.
- **Site build**: `apps/site/src/integrations/static-media.ts`, registered in `apps/site/astro.config.mjs`.

## Tests

- `shade/features/media/server/media.test.ts` (Postgres integration): upload with sniffed type, stripped metadata
  and variants; refusal of disallowed files whatever they claim; PDFs as documents; list filters; AI may only
  change alt text; alt text per language; usage (fields, block trees, settings, published-only), delete guard and
  rebuild on live changes; delete removes every stored file.
- `shade/features/media/server/images.test.ts`: type sniffing and EXIF orientation, non-images, metadata
  stripping, GIF animation kept, variants without upscaling.
- `shade/features/media/server/storage/local.test.ts`: key safety (path traversal), write/read/delete, tidy
  folders, URLs.
- `shade/features/media/server/storage/s3.test.ts`: against an in-memory S3 (signing, path-style and
  virtual-host addressing, prefix, cache header, errors without credentials); against a real server when
  `SHADE_TEST_S3_ENDPOINT` is set (not in CI).
- `apps/site/src/integrations/static-media.test.ts`: copies each referenced file once and rewrites references;
  a missing file fails the build.
- `shade/features/publishing/server/public.test.ts`: `getPublicMedia` returns alt text per language.
- `e2e/tests/media.spec.ts` (Playwright): upload an image and set alt text in two languages; upload a PDF,
  filter on *Documents (PDF)*, and choose it in a Download block's file field.
- `media.test.ts` also: *Missing alt text* counts a missing translation; a file the storage would not delete is
  remembered and deleted by `deleteOrphanedFiles` once the storage works again.
- `collections.test.ts` (Postgres): a PDF in an image field or a hero image, and an image in a Download block, are
  refused.
- `apps/site/src/integrations/static-media.test.ts`: files kept from an earlier build (`cacheDir`) are copied, not
  downloaded again.
- `e2e/tests/media.spec.ts` also: the upload text, and a PDF's details without image facts; the list view and sort
  (remembered after a reload), replacing a file (same id and alt text, new storage key) and cropping it.
- `media.test.ts` also: replacing in place (same id, alt and focal point, old files gone; no PDF for an image, not
  for AI users), cropping (focal point reset, refused outside the image or too small), sorting.

## Open points

None known.
