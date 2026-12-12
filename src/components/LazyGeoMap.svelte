<script lang="ts">
  // The map (Leaflet, ~150 kB) is only needed in the map modes, so it is fetched when first shown.
  import type { Component, ComponentProps } from 'svelte'
  import type GeoMap from './GeoMap.svelte'

  type Props = ComponentProps<typeof GeoMap>

  let props: Props = $props()
  let Inner = $state<Component<Props> | null>(null)
  let failed = $state(false)
  $effect(() => {
    import('./GeoMap.svelte').then(
      (m) => (Inner = m.default as Component<Props>),
      () => (failed = true),
    )
  })
</script>

{#if Inner}
  <Inner {...props} />
{:else}
  <div class="muted center" style="display:grid;place-items:center;min-height:{props.height ?? '40vh'}">
    {failed ? 'Could not load the map. Check your connection.' : 'Loading map…'}
  </div>
{/if}
