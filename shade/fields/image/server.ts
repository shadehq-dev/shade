import type { FieldDescriptor } from '../../features/entries/shared/fields'
import { MEDIA_TARGET, type ServerFieldType } from '../server-types'

/** Image and file fields: `<name>_id` ↔ `{ mediaId }`. */
export const mediaServer: ServerFieldType = {
  toColumns: (_field, value, { prop }) => ({ [prop('id')]: (value as { mediaId?: string } | null | undefined)?.mediaId ?? null }),
  fromColumns: (_field, row, { prop }) => {
    const id = row[prop('id')]
    return id ? { mediaId: id } : null
  },
  references: (field: FieldDescriptor, value, path, found) => {
    found.media.push({ id: (value as { mediaId: string }).mediaId, path, image: field.kind === 'image' })
  },
  referrer: (_field, target) => target === MEDIA_TARGET ? { suffix: 'id' } : null
}

export const imageServer = mediaServer
