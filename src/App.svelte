<script lang="ts">
  import Home from './components/Home.svelte'
  import Host from './components/Host.svelte'
  import Play from './components/Play.svelte'
  import { normalizeCode } from './lib/format'
  import { BUILD, versionFull } from './lib/version'

  function parse(h: string) {
    const [path, query] = h.replace(/^#\/?/, '').split('?')
    const pw = new URLSearchParams(query).get('pw') ?? ''
    const parts = path.split('/').filter(Boolean)
    if (parts[0] === 'host') return { page: 'host' as const, code: normalizeCode(parts[1] ?? ''), fp: '', pw: '' }
    if (parts[0] === 'join' && parts[1]) return { page: 'play' as const, code: normalizeCode(parts[1]), fp: parts[2] ?? '', pw }
    return { page: 'home' as const, code: '', fp: '', pw: '' }
  }
  let route = $state(parse(location.hash))
  $effect(() => {
    const on = () => (route = parse(location.hash))
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  })
</script>

{#if route.page === 'host'}
  <Host code={route.code} />
{:else if route.page === 'play'}
  {#key route.code + route.fp}<Play code={route.code} fp={route.fp} pw={route.pw} />{/key}
{:else}
  <Home />
{/if}

<div class="version">{versionFull(BUILD)}</div>

<style>
  .version {
    position: fixed;
    left: 6px;
    bottom: 4px;
    z-index: 5;
    font-size: 0.7rem;
    opacity: 0.55;
    pointer-events: none;
  }
</style>
