import type { FieldDescriptor, FieldOf } from '../descriptor.ts'
import { MEDIA_TARGET, type ServerFieldType } from '../server-types.ts'

/** What an image field takes. */
export const IMAGES = ['image/*'] as const

/** Image and file fields: `<name>_id` ↔ `{ mediaId }`; an image field takes images, a file field its `accept`. */
export const mediaServer: ServerFieldType = {
  toColumns: (_field, value, { prop }) => ({ [prop('id')]: (value as { mediaId?: string } | null | undefined)?.mediaId ?? null }),
  fromColumns: (_field, row, { prop }) => {
    const id = row[prop('id')]
    return id ? { mediaId: id } : null
  },
  references: (field: FieldDescriptor, value, path, found) => {
    const accept = field.kind === 'image' ? IMAGES : (field as FieldOf<'file'>).accept
    found.media.push({ id: (value as { mediaId: string }).mediaId, path, image: field.kind === 'image', ...(accept ? { accept } : {}) })
  },
  referrer: (_field, target) => target === MEDIA_TARGET ? { suffix: 'id' } : null,
  // A file's id, or its file name, which the import looks up in the media library.
  fromText: () => text => ({ mediaId: text.trim() }),
  // The file's id.
  toText: () => value => String((value as { mediaId: string }).mediaId)
}

export const imageServer = mediaServer
