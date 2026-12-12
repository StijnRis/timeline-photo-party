<script lang="ts">
  import { onMount } from 'svelte'
  import { HostGame } from '../lib/host'
  import { loadSession } from '../lib/persist'
  import HostRoom from './HostRoom.svelte'

  let { code = '' }: { code?: string } = $props()
  let game = $state<HostGame | null>(null)

  // The room code lives in the address (#/host/<code>), so a reload lands in the same room. When this
  // browser saved that room, the game is restored by itself and the phones rejoin their seats.
  onMount(async () => {
    const saved = await loadSession()
    game = saved && (!code || saved.code === code) ? await HostGame.fromSaved(saved) : new HostGame()
    history.replaceState(null, '', `#/host/${game.code}`)
  })
</script>

{#if game}
  <HostRoom {game} />
{:else}
  <div class="narrow col center" style="min-height:100dvh;justify-content:center">
    <div style="font-size:3rem">🔄</div>
    <h2>Opening the room…</h2>
  </div>
{/if}
