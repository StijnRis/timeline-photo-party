<script lang="ts">
  import Confetti from './Confetti.svelte'
  import type { HostGame } from '../lib/host'
  import { fmtDate, plural } from '../lib/format'
  import { ranking } from '../lib/ranking'

  let { game, onnew }: { game: HostGame; onnew: () => void } = $props()
  // svelte-ignore state_referenced_locally
  const ui = game.ui
  const snap = $derived($ui.snap)
  const ranks = $derived(ranking(snap.players))
  const winners = $derived(ranks.filter((r) => snap.winnerIds.includes(r.player.id)).map((r) => r.player))
  const others = $derived(ranks.filter((r) => !snap.winnerIds.includes(r.player.id)))
  const title = $derived(`${winners.map((w) => w.name).join(' & ') || 'Nobody'} ${winners.length > 1 ? 'win' : 'wins'}`)
</script>

<Confetti />
<div class="finale">
  <header>
    <div class="faces">
      {#each winners as w (w.id)}
        {#if $ui.avatars[w.id]}<img class="avatar" src={$ui.avatars[w.id]} alt="" />{:else}<div class="avatar">{w.name[0]}</div>{/if}
      {/each}
    </div>
    <h1>{title}</h1>
  </header>

  <!-- the winning collection, laid out like prints thrown on the table -->
  <div class="prints">
    {#each winners.flatMap((w) => w.cards) as c, i (c.id)}
      <figure style="--tilt:{((i * 37) % 9) - 4}deg;animation-delay:{0.3 + i * 0.18}s">
        {#if $ui.urls[c.id]}<img src={$ui.urls[c.id]} alt="" />{:else}<div class="blank"></div>{/if}
        <figcaption>
          <b>{fmtDate(c.date)}</b>
          {#if snap.places[c.id]}<span>{snap.places[c.id]}</span>{/if}
        </figcaption>
      </figure>
    {/each}
  </div>

  {#if others.length}
    <ol class="rest">
      {#each others as { player, rank } (player.id)}
        <li>
          <b class="rank">{rank}</b>
          {#if $ui.avatars[player.id]}<img class="avatar" src={$ui.avatars[player.id]} alt="" />{:else}<div class="avatar">{player.name[0]}</div>{/if}
          <span class="name">{player.name}</span>
          <span class="strip">
            {#each player.cards as c (c.id)}{#if $ui.urls[c.id]}<img src={$ui.urls[c.id]} alt={fmtDate(c.date)} />{/if}{/each}
          </span>
          <b>{plural(player.cards.length, 'card')}</b>
        </li>
      {/each}
    </ol>
  {/if}

  <div class="row buttons">
    <button class="primary big" onclick={() => game.playAgain()}>Play again with new photos</button>
    <button class="ghost" onclick={onnew}>New game</button>
  </div>
</div>

<style>
  .finale {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2rem;
    padding: 2rem 1rem;
  }
  /* centred while it fits, scrolls from the top when it does not */
  .finale > :first-child {
    margin-top: auto;
  }
  .finale > :last-child {
    margin-bottom: auto;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 1.5rem;
    flex-wrap: wrap;
  }
  h1 {
    margin: 0;
    font-size: clamp(3rem, 9vw, 7rem);
    color: var(--accent);
    text-align: center;
  }
  .faces {
    display: flex;
    gap: 0.5rem;
  }
  .faces .avatar {
    width: clamp(72px, 9vw, 128px);
    height: clamp(72px, 9vw, 128px);
    font-size: 2.5rem;
    border: 4px solid var(--accent);
  }
  .prints {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 1rem;
    max-width: 1200px;
  }
  figure {
    margin: 0;
    width: clamp(140px, 14vw, 200px);
    padding: 8px 8px 10px;
    background: var(--text);
    color: var(--bg);
    border-radius: 3px;
    box-shadow: 0 12px 28px rgb(0 0 0 / 0.5);
    transform: rotate(var(--tilt));
    text-align: center;
    animation: deal 0.5s var(--ease) both;
  }
  figure img,
  .blank {
    display: block;
    width: 100%;
    aspect-ratio: 1;
    object-fit: cover;
    background: var(--line);
  }
  figcaption {
    display: flex;
    flex-direction: column;
    padding-top: 8px;
    font-size: 0.8rem;
    line-height: 1.25;
  }
  figcaption b {
    font-family: var(--mono);
    font-size: 0.95rem;
  }
  @keyframes deal {
    from {
      transform: translateY(-60px) rotate(0) scale(1.25);
      opacity: 0;
    }
  }
  .rest {
    list-style: none;
    margin: 0;
    padding: 0;
    width: min(760px, 100%);
  }
  .rest li {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    padding: 0.6rem 0;
    border-top: 1px solid var(--line);
    font-size: 1.2rem;
  }
  .rank {
    width: 1.5rem;
    color: var(--muted);
  }
  .name {
    min-width: 6rem;
  }
  .strip {
    flex: 1;
    min-width: 0;
    display: flex;
    gap: 4px;
    overflow: hidden;
  }
  .strip img {
    width: 40px;
    height: 40px;
    object-fit: cover;
    border-radius: 4px;
  }
  .buttons {
    justify-content: center;
  }
  @media (prefers-reduced-motion: reduce) {
    figure {
      animation: none;
    }
  }
</style>
