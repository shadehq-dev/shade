<script lang="ts">
  let { data } = $props()
</script>

<svelte:head>
  <title>{data.title}</title>
</svelte:head>

<main>
  <h1>{data.title}</h1>
  <dl>
    {#each data.fields as [name, value] (name)}
      <dt>{name}</dt>
      <dd>{value}</dd>
    {/each}
  </dl>
  <p><a href="/collections/{encodeURIComponent(data.collection)}">All of {data.collection}</a></p>
</main>
