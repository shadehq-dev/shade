# Phase 03: Media library

Read CLAUDE.md and docs/ first. Scaffolding mode.

## Schema
- `Media`, `MediaVariant` (width, height, format, storageKey, size), `FocalPoint`, `UpdateMediaInput`, `MediaUsage`
- Constants: `ALLOWED_IMAGE_MIME`, `IMAGE_VARIANT_WIDTHS`

## Database
- media table (filename, storageKey unique, mime, size, width, height, alt, focal JSON, variants JSON, createdBy, createdAt)

## Storage (packages/core/src/storage)
- `StorageDriver` interface: put, get, delete, exists, url
- `createLocalStorage({ root, publicBaseUrl })` and `createS3Storage(options)` — stubs with JSDoc (path traversal guard for local)
- CMS `useMediaStorage()` choosing the driver from runtime config (name it that — Nitro already has `useStorage`)

## Service stubs (media.ts)
listMedia (search, mime filter, missingAlt filter), getMedia, uploadMedia (JSDoc: validate mime and size, strip EXIF, store original, generate variants without upscaling), updateMedia (ai role may only change alt), getMediaUsage, deleteMedia (CONFLICT when in use)

Also add the publish rule to the `publishPage` JSDoc: images used on the page must have alt text.

## CMS wiring
- Multipart upload route, list/get/update/delete/usage routes

## Admin UI shells
- Media grid page with upload dropzone, search and filters
- Media detail slide-over: alt text, focal point picker, usage list
- `MediaPicker` modal and the `FieldImage` field component using it

## Done when
- Typechecks; `docs/todo/03-media.md` exists. Ask me before adding sharp or an S3 client.
