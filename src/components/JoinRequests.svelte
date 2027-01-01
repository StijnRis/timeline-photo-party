<script lang="ts">
  import type { HostGame } from '../lib/host'

  /** People waiting to be let in: shown in the lobby and during the game. */
  let { game }: { game: HostGame } = $props()
  // svelte-ignore state_referenced_locally
  const ui = game.ui
  const pending = $derived($ui.snap.players.filter((p) => p.pending))
</script>

{#if pending.length}
  <div class="panel col" style="border-color:var(--accent);flex:none">
    <b>Join requests</b>
    {#each pending as p (p.id)}
      <div class="row">
        {#if $ui.avatars[p.id]}<img class="avatar" src={$ui.avatars[p.id]} alt="" />{:else}<div class="avatar">{p.name[0]}</div>{/if}
        <span class="grow"><b>{p.name}</b> <span class="tag">{p.role === 'audience' ? 'spectator' : 'player'}</span></span>
        <button class="green small" onclick={() => game.approve(p.id, true)}>Let in</button>
        <button class="ghost small" onclick={() => game.approve(p.id, false)}>Decline</button>
      </div>
    {/each}
  </div>
{/if}
