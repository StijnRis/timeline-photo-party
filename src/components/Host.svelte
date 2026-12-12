<script lang="ts">
  import { onMount } from 'svelte'
  import { HostGame } from '../lib/host'
  import { loadSession, type SavedSession } from '../lib/persist'
  import HostRoom from './HostRoom.svelte'

  let saved = $state<SavedSession | null>(null)
  let game = $state<HostGame | null>(null)
  let busy = $state(false)
  let checking = $state(true)

  onMount(async () => {
    saved = await loadSession()
    if (!saved) game = new HostGame()
    checking = false
  })

  async function resume() {
    if (!saved) return
    busy = true
    game = await HostGame.fromSaved(saved)
  }

  async function fresh() {
    await HostGame.discardSaved()
    saved = null
    game = new HostGame()
  }

  const ago = (t: number) => {
    const m = Math.max(1, Math.round((Date.now() - t) / 60000))
    return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`
  }
  const people = $derived(saved?.engine.players.filter((p) => !p.pending) ?? [])
  const where = $derived(saved ? (saved.engine.phase === 'lobby' ? 'in the lobby' : `at turn ${saved.engine.turnN}`) : '')
</script>

{#if game}
  <HostRoom {game} />
{:else if !checking && saved}
  <div class="narrow col center" style="min-height:100dvh;justify-content:center">
    <div style="font-size:3rem">🔄</div>
    <h2>Continue your game?</h2>
    <p class="muted">
      Room <b class="code">{saved.code}</b> was open {ago(saved.at)}: {people.length} {people.length === 1 ? 'person' : 'people'}, {where}.
      Phones rejoin by themselves. Photos on folder-loaded libraries need to be loaded again.
    </p>
    <button class="pink big" onclick={resume} disabled={busy}>{busy ? 'Restoring…' : 'Continue this game'}</button>
    <button class="ghost" onclick={fresh} disabled={busy}>Start a new game</button>
    <a href="#/">Back</a>
  </div>
{/if}
