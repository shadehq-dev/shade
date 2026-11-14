<script lang="ts">
  /**
   * The visual editor's canvas in the browser: `connectCanvas` does the editor's side (its tree and changes, outlines,
   * selection); the site renders each draft at `/preview/canvas/render`.
   */
  import { onMount } from 'svelte'
  import { connectCanvas } from '@shadestack/client/canvas'
  import { ShadeTree } from '@shadestack/sveltekit'

  let { data } = $props()

  onMount(() => {
    const canvas = connectCanvas({
      adminOrigin: data.adminOrigin,
      async render(body) {
        const response = await fetch('/preview/canvas/render', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
        if (response.status === 401) return { error: 'expired' }
        return response.ok ? { html: await response.text() } : { error: 'failed' }
      }
    })
    return () => canvas.stop()
  })
</script>

<main>
  <ShadeTree result={data.result} />
</main>
