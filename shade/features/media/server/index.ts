// Media's front door for other parts' server code (decision 0048). Grows as parts move off its internals.
export { getPublicMedia, publicMediaById } from './public'
export { media } from './media.sql'
// The library's own services, for the plugin SDK's content services (decision 0055): permission-checked and audited.
export { getMedia, listMedia, uploadMedia, type UploadedFile } from './media'
