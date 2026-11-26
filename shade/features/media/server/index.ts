// Media's front door for other parts' server code (decision 0004). Grows as parts move off its internals.
export { getPublicMedia, publicMediaById } from './public.ts'
// The library's own services, for the plugin SDK's content services (decision 0008): permission-checked and audited.
export { findMediaTypes, getMedia, importMedia, listMedia, updateMedia, uploadMedia, type UploadedFile } from './media.ts'
// Its part of the trash (decision 0005 point 14): the Trash screen and retention's `trash` kind are the trash feature's.
export { purgeExpiredMedia, purgeMedia, trashedMedia } from './trash.ts'
export { mediaBriefsOf, mediaIdsByFilename } from './directory.ts'
// The keys the media table points at, for a backup of an instance with S3 media (decision 0003 point 9.2).
export { mediaStorageKeys } from './keys.ts'
// A plugin's own drawing as a PNG, through the image library the media library uses (the SDK's `svgToPng`).
export { svgToPng } from './images.ts'
// The library in an instance's export (decision 0003 point 11).
export { exportedMedia } from './export.ts'
// Who hears of deleted files: content delivery purges their addresses from a CDN (decision 0017 point 11.3).
