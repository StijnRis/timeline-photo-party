<script lang="ts">
  import { onMount } from 'svelte'
  import type { HostGame } from '../lib/host'
  import HostLobby from './HostLobby.svelte'
  import HostStage from './HostStage.svelte'

  let { game }: { game: HostGame } = $props()
  // svelte-ignore state_referenced_locally
  const ui = game.ui
  let failed = $state('')

  onMount(() => {
    game
      .open()
      .catch(
        (e) =>
          (failed =
            e?.type === 'unavailable-id'
              ? 'This room code is already in use, reload to get a new one.'
              : `Could not reach the signalling server (${e?.type ?? e}).`),
      )
    const warn = (e: BeforeUnloadEvent) => {
      if ($ui.snap.phase !== 'lobby' || $ui.snap.players.length) e.preventDefault()
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('beforeunload', warn)
      game.destroy()
    }
  })
</script>

{#if failed}
  <div class="narrow col center" style="min-height:100dvh;justify-content:center">
    <h2>😕 Could not open the room</h2>
    <p class="err">{failed}</p>
    <button onclick={() => location.reload()}>Try again</button>
    <a href="#/">Back</a>
  </div>
{:else if $ui.snap.phase === 'lobby'}
  <HostLobby {game} />
{:else}
  <HostStage {game} />
{/if}
