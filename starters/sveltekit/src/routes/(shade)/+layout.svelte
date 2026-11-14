<script lang="ts">
  let { data, children } = $props()
</script>

<svelte:head>
  <!-- The site's styles and theme, compiled and checked by SHADE. -->
  {@html data.head}
</svelte:head>

{@render children()}
