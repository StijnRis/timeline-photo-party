<script lang="ts">
  import type { CardPub } from '../lib/types'
  import { fmtDate } from '../lib/format'

  let {
    cards,
    urls = {},
    selected = null,
    marks = [],
    votes = [],
    interactive = false,
    vertical = false,
    compact = false,
    big = false,
    highlight = null,
    onpick,
  }: {
    cards: CardPub[]
    urls?: Record<string, string>
    selected?: number | null
    /** extra slot markers, e.g. challengers */
    marks?: { slot: number; label: string; color?: string }[]
    votes?: number[]
    interactive?: boolean
    vertical?: boolean
    compact?: boolean
    /** large uncropped thumbnails for the big screen */
    big?: boolean
    highlight?: string | null
    onpick?: (slot: number) => void
  } = $props()

  const maxVotes = $derived(Math.max(1, ...votes))
</script>

<div class="tl" class:vertical class:compact class:big>
  {#each Array(cards.length + 1) as _, slot}
    <button
      class="slot"
      class:sel={selected === slot}
      class:static={!interactive}
      disabled={!interactive}
      onclick={() => onpick?.(slot)}
      aria-label={`Place at position ${slot + 1}`}
    >
      {#if selected === slot}<span class="pin">📍</span>{:else if interactive}<span class="plus">+</span>{/if}
      {#each marks.filter((m) => m.slot === slot) as m}
        <span class="mark" style="background:{m.color ?? 'var(--blue)'}">{m.label}</span>
      {/each}
      {#if votes[slot]}
        <span class="votes" style="height:{20 + (votes[slot] / maxVotes) * 30}px" title="{votes[slot]} votes">{votes[slot]}</span>
      {/if}
    </button>
    {#if slot < cards.length}
      {@const c = cards[slot]}
      <div class="card" class:hl={highlight === c.id}>
        {#if urls[c.id]}<img src={urls[c.id]} alt="" />{/if}
        <div class="d">{fmtDate(c.date)}</div>
      </div>
    {/if}
  {/each}
</div>

<style>
  .tl {
    display: flex;
    align-items: stretch;
    gap: 6px;
    overflow-x: auto;
    flex-wrap: nowrap;
    padding: 8px 4px 12px;
    scroll-snap-type: x proximity;
  }
  .tl.vertical {
    flex-direction: column;
    overflow-x: visible;
  }
  .card {
    flex: none;
    background: var(--card);
    border: 2px solid var(--line);
    border-radius: 14px;
    overflow: hidden;
    width: clamp(170px, 15vw, 260px);
    text-align: center;
    animation: pop 0.3s;
    scroll-snap-align: center;
  }
  .vertical .card {
    width: 100%;
  }
  .card img {
    display: block;
    width: 100%;
    height: clamp(120px, 14vh, 200px);
    object-fit: contain;
    background: #0006;
  }
  .big .card {
    width: auto;
    min-width: 140px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .big .card img {
    width: auto;
    max-width: 38vw;
    height: clamp(160px, 26vh, 360px);
    margin: 0 auto;
  }
  .big .d {
    font-size: 1.15rem;
  }
  .big .slot {
    width: 44px;
  }
  .vertical .card img {
    display: none;
  }
  .card.hl {
    border-color: var(--green);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--green) 40%, transparent);
  }
  .d {
    padding: 0.5em;
    font-weight: 700;
    font-size: 0.95rem;
  }
  .compact .card {
    width: 74px;
    border-radius: 8px;
    border-width: 1px;
  }
  .compact .card img {
    height: 46px;
  }
  .compact .d {
    padding: 0.2em 0.1em;
    font-size: 0.62rem;
    white-space: nowrap;
  }
  .slot {
    flex: none;
    position: relative;
    width: 38px;
    min-height: 52px;
    padding: 0;
    border-radius: 12px;
    background: transparent;
    border: 2px dashed var(--line);
    color: var(--muted);
    font-size: 1.3rem;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
  }
  .compact .slot {
    width: 6px;
    min-height: 22px;
    border-radius: 4px;
    border: 0;
  }
  .vertical .slot {
    width: 100%;
    min-height: 48px;
    flex-direction: row;
  }
  .slot.static {
    border-color: transparent;
    background: none;
    opacity: 1;
  }
  .slot:disabled {
    opacity: 1;
    cursor: default;
  }
  .slot.sel {
    background: var(--pink);
    border: 2px solid var(--pink);
    color: #fff;
  }
  .mark {
    font-size: 0.65rem;
    font-weight: 800;
    color: #14102b;
    border-radius: 6px;
    padding: 1px 5px;
    white-space: nowrap;
  }
  .votes {
    position: absolute;
    bottom: 100%;
    left: 50%;
    transform: translateX(-50%);
    min-width: 22px;
    background: var(--blue);
    color: #14102b;
    font-size: 0.75rem;
    font-weight: 800;
    border-radius: 6px 6px 0 0;
    display: grid;
    place-items: end center;
    padding-bottom: 1px;
  }
  .vertical .votes {
    display: none;
  }
</style>
