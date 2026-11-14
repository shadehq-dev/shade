<script lang="ts">
  let { data } = $props()
</script>

<svelte:head>
  <title>{data.siteName}</title>
</svelte:head>

<main>
  <h1>{data.siteName}</h1>
  <p>
    This page reads SHADE's settings. A collection with a public API lists its published entries at
    <code>/collections/&lt;its slug&gt;</code>.
  </p>
  <p>Languages: {data.languages.join(', ')}</p>
</main>
