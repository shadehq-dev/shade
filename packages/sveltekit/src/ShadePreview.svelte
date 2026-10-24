<script lang="ts">
  /**
   * The draft page in SHADE's visual editor (decision 0017): renders ShadeBlocks with the editor's marks and connects
   * the preview bridge, so the editor's unsaved changes show at once. Use it on the site's preview route, with the page
   * read by `client.preview(token)` (the token is in the route's `?token=`).
   */
  import { connectPreview } from '@shadestack/client/preview'
  import type { BlockNode, PublishedMedia } from '@shadestack/client'
  import { onMount, tick } from 'svelte'
  import ShadeBlocks from './ShadeBlocks.svelte'
  import type { ShadePreviewProps } from './types'

  let { page, site, components, adminOrigin, onLayout, data, alternates, icon }: ShadePreviewProps = $props()

  let content = $state<BlockNode[] | undefined>(undefined)
  let media = $state<Record<string, PublishedMedia>>({})

  onMount(() => {
    const bridge = connectPreview({
      adminOrigin,
      pageId: page.id,
      async onUpdate(next, added) {
        content = next
        media = { ...media, ...added }
        // Let Svelte render before the bridge redraws its outlines.
        await tick()
      },
      ...(onLayout ? { onLayout } : {})
    })
    return () => bridge.stop()
  })
</script>

<ShadeBlocks {page} {site} blocks={content ?? page.content} {media} preview {data} {alternates} {icon} {components} />
