<script lang="ts">
  import { onMount } from 'svelte'
  import type { HostGame } from '../lib/host'
  import HostLobby from './HostLobby.svelte'
  import HostStage from './HostStage.svelte'
  import { BUILD, versionFull } from '../lib/version'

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

{#if $ui.versionClash !== null}
  <div class="overlay">
    <div class="panel col center" style="max-width:30rem;border-color:var(--yellow)">
      <h2>⚠️ A phone runs a different version</h2>
      <div>This screen: <b>{versionFull(BUILD)}</b></div>
      <div>The phone: <b>{$ui.versionClash ? versionFull($ui.versionClash) : 'an older version'}</b></div>
      <div class="muted">
        Only the same version can play together. Refresh the phone's page{$ui.versionClash > BUILD ? ' and this host screen' : ''}, then join again.
      </div>
      <div class="row" style="justify-content:center">
        <button onclick={() => location.reload()}>Refresh this screen</button>
        <button class="ghost" onclick={() => game.dismissVersionClash()}>Dismiss</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .overlay {
    position: fixed;
    inset: 0;
    z-index: 50;
    display: grid;
    place-items: center;
    padding: 1rem;
    background: rgb(0 0 0 / 0.7);
  }
</style>
