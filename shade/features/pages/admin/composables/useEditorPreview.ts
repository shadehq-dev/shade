import type { BlockTree } from '../../../../blocks/types'
import type { Media } from '../../../media/shared/media'
import { PreviewToAdminMessage, type AdminToPreviewMessage, type BridgePayload } from '../../../publishing/shared/bridge'
import type { PublicMedia } from '../../../publishing/shared/public'
import type { Editor } from './useEditor'

/** What `VisualPreview` exposes. */
interface PreviewHandle {
  send: (message: BridgePayload<AdminToPreviewMessage>) => void
  frame: () => Window | null
}

/** Every `mediaId` in a tree (images added in the editor that the preview has not seen yet). */
function mediaIds(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) mediaIds(item, out)
  } else if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    if (typeof record.mediaId === 'string') out.add(record.mediaId)
    for (const child of Object.values(record)) mediaIds(child, out)
  }
  return out
}

const toPublic = (media: Media): PublicMedia => ({
  id: media.id,
  url: media.url,
  mime: media.mime,
  width: media.width,
  height: media.height,
  alt: media.alt,
  focal: media.focal,
  variants: media.variants.map(variant => ({ width: variant.width, height: variant.height, format: variant.format, url: variant.url }))
})

/**
 * Connects the page editor to its live preview (the bridge, decision 0008):
 * - editor → preview: selection, hover, and every content change (`update`, debounced; images the preview has not
 *   seen are fetched and sent along);
 * - preview → editor: `ready` (resend selection and content), clicks select, hovering mirrors.
 * Messages are only accepted from the site origin and the preview's own window.
 */
export function useEditorPreview(editor: Editor, preview: Readonly<Ref<PreviewHandle | null>>, siteOrigin: Ref<string>) {
  const media = new Map<string, PublicMedia>()

  async function mediaFor(tree: BlockTree): Promise<Record<string, PublicMedia>> {
    const missing = [...mediaIds(tree)].filter(id => !media.has(id))
    await Promise.all(missing.map(async (id) => {
      try {
        media.set(id, toPublic(await $fetch<Media>(`/api/media/${id}`)))
      } catch {
        // A missing image renders nothing; publishing reports it.
      }
    }))
    return Object.fromEntries([...mediaIds(tree)].flatMap(id => media.has(id) ? [[id, media.get(id)!]] : []))
  }

  async function sendContent() {
    const tree = editor.state.value.tree
    preview.value?.send({ type: 'update', content: tree, media: await mediaFor(tree) })
  }
  const sendContentSoon = useDebounceFn(sendContent, 150)
  editor.onChange(() => void sendContentSoon())

  const inView = useState<string | null>('editor:in-view', () => null)

  // Selecting in the outline brings the block into view; a click in the preview already has it in view.
  let selectedInPreview: string | null = null
  watch(() => editor.state.value.selectedId, (id) => {
    preview.value?.send({ type: 'select', id })
    if (id && id !== selectedInPreview) preview.value?.send({ type: 'scroll-to', id, behavior: 'smooth' })
    selectedInPreview = null
  })
  watch(() => editor.state.value.hoveredId, id => preview.value?.send({ type: 'hover', id }))

  useEventListener(window, 'message', (event: MessageEvent) => {
    if (!siteOrigin.value || event.origin !== siteOrigin.value || event.source !== preview.value?.frame()) return
    const parsed = PreviewToAdminMessage.safeParse(event.data)
    if (!parsed.success) return
    const message = parsed.data
    switch (message.type) {
      case 'ready':
        preview.value?.send({ type: 'select', id: editor.state.value.selectedId })
        // Unsaved changes are not in the draft the preview loaded.
        if (editor.state.value.dirty) void sendContent()
        break
      case 'select':
        selectedInPreview = message.id
        editor.select(message.id)
        break
      case 'hover':
        editor.hover(message.id)
        break
      case 'scroll-sync':
        // The block at the top of the preview: the outline marks its row and keeps it in view.
        inView.value = message.id
        break
      default:
        // `reorder` (dragging inside the preview) is not offered: blocks move in the outline.
        break
    }
  })
}
