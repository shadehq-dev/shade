# Phase 03 — Media library: todo

Implemented already: schemas and constants, the media table, `useMediaStorage()` (driver selection,
lazy in the service context), all media routes including multipart upload, the /uploads file route,
and the admin UI shells.

## 0. Decisions — ask/confirm before adding
- [x] Image library: **sharp**. Native, so it is kept out of the API bundle and installed for Linux in `apps/api/Dockerfile`.
- [ ] S3 client for `packages/core/src/storage/s3.ts`: **aws4fetch** when a client needs R2/S3 (not added yet).
- [x] Media table (in the initial migration).

## 1. Storage — `packages/core/src/storage/`
- [x] `local.ts` — `resolveKey` (path traversal guard) + tests in `local.test.ts`
- [x] `local.ts` — `createLocalStorage` (atomic writes)
- [ ] `s3.ts` — `createS3Storage` (only when needed)
- [ ] `apps/api/src/routes/admin/uploads.ts` — already serves only allow-listed image extensions (phase 08); revisit if you add formats

## 2. Images — `packages/core/src/images.ts`
- [x] `readImageInfo` (sniff from bytes, EXIF orientation)
- [x] `stripMetadata`
- [x] `createVariants` (no upscaling) — tests in `images.test.ts`

## 3. Media service — `packages/core/src/services/media.ts`
- [x] `findMediaReferences`
- [x] `uploadMedia`
- [x] `listMedia`, `getMedia`
- [x] `updateMedia` — ai may only change alt
- [x] `getMediaUsage` — every collection's image/file fields and block trees (`findMediaUsers` in `entries/refs.ts`) plus the default social image
- [x] `deleteMedia` — CONFLICT when in use (integration tests in `services/media.test.ts`)
- [x] Alt-text rule on publish (the collection service's `altTextIssues`, used by `publishPage`)

## 4. Admin UI — `apps/cms/app`
- [x] `pages/media.vue` — fetch with filters, upload
- [x] `components/media/MediaDetailSlideover.vue` — save, usage, delete
- [x] `components/media/MediaFocalPointPicker.vue` — pointer + keyboard
- [x] `components/media/MediaPicker.vue` — list, search, inline upload
- [x] `components/field/FieldImage.vue` — resolve the current media item for the thumbnail
