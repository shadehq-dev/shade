<script lang="ts">
  let { data } = $props()
</script>

<svelte:head>
  <title>{data.collection}</title>
</svelte:head>

<main>
  <h1>{data.collection}</h1>
  {#if data.entries.length === 0}
    <p>Nothing published yet.</p>
  {:else}
    <ul>
      {#each data.entries as entry (entry.id)}
        <li><a href="/collections/{encodeURIComponent(data.collection)}/{encodeURIComponent(entry.id)}">{entry.title}</a></li>
      {/each}
    </ul>
  {/if}
</main>
