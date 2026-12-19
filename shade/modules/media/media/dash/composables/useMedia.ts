import type { Media } from '../../shared/media.ts'

/**
 * Shared media helpers: a per-session cache of media items by id (thumbnails in image fields), and uploads
 * that send one request per file so each file gets its own error.
 */
export function useMedia() {
  const cache = useState<Record<string, Media>>('media-items', () => ({}))
  const toast = useToast()
  const { t } = useNuxtApp().$i18n

  function remember(items: readonly Media[]) {
    cache.value = { ...cache.value, ...Object.fromEntries(items.map(item => [item.id, item])) }
  }

  function forget(id: string) {
    const { [id]: _removed, ...rest } = cache.value
    cache.value = rest
  }

  /** The cached item, loading it once when missing. Resolves to null when it no longer exists. */
  async function load(id: string): Promise<Media | null> {
    if (cache.value[id]) return cache.value[id]
    try {
      const item = await $fetch<Media>(`/api/media/${encodeURIComponent(id)}`)
      remember([item])
      return item
    } catch {
      return null
    }
  }

  /** Uploads files one by one. Failures are toasted per file; returns the items that were stored. */
  async function upload(files: readonly File[]): Promise<Media[]> {
    const created: Media[] = []
    for (const file of files) {
      const body = new FormData()
      body.append('file', file)
      try {
        const [item] = await $fetch<Media[]>('/api/media', { method: 'POST', body })
        if (item) created.push(item)
      } catch (error) {
        toast.add({ title: t('media.upload.failed', { name: file.name }), description: isServerGone(error) ? t('media.upload.serverRestarted') : apiErrorMessage(error), color: 'error' })
      }
    }
    remember(created)
    if (created.length) {
      toast.add({
        title: created.length === 1 ? t('media.upload.uploadedOne', { name: created[0]!.filename }) : t('media.upload.uploadedMany', { count: created.length }),
        description: t('media.upload.altReminder'),
        color: 'success'
      })
    }
    return created
  }

  return { cache, remember, forget, load, upload }
}

/** Smallest variant at least `minWidth` wide in a browser-friendly format, or the original. */
export function thumbnailUrl(media: Media, minWidth = 320): string {
  const webp = media.variants.filter(variant => variant.format === 'webp').sort((a, b) => a.width - b.width)
  return (webp.find(variant => variant.width >= minWidth) ?? webp.at(-1))?.url ?? media.url
}
