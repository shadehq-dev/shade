<script lang="ts">
  import Page from '#lib/editor/Page.svelte'

  let { data } = $props()
</script>

<Page page={data} />
