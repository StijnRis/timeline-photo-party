<script lang="ts">
  import Icon from './Icon.svelte'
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
    span = null,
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
    /** compact: shared start and end, e.g. the first and last date of all photos */
    span?: { min: number; max: number } | null
    onpick?: (slot: number) => void
  } = $props()

  const maxVotes = $derived(Math.max(1, ...votes))

  /** compact: a line from the first to the last date with a stripe per card */
  const dates = $derived(cards.map((c) => c.date))
  const lo = $derived(span?.min ?? Math.min(...dates))
  const hi = $derived(span?.max ?? Math.max(...dates))
  const at = (d: number) => (hi > lo ? ((d - lo) / (hi - lo)) * 100 : 50)

  /** vertical: what a slot sits between, always shown */
  function bounds(slot: number) {
    if (!cards.length) return ''
    if (slot === 0) return `before ${fmtDate(cards[0].date)}`
    if (slot === cards.length) return `after ${fmtDate(cards[slot - 1].date)}`
    return `${fmtDate(cards[slot - 1].date)} – ${fmtDate(cards[slot].date)}`
  }

  /** big screen: when the cards do not fit, drift slowly back and forth */
  let el = $state<HTMLDivElement>()
  $effect(() => {
    if (!el || vertical || compact || interactive) return
    const node = el
    let pos = node.scrollLeft
    let dir = 1
    let wait = 0
    let last = performance.now()
    let raf = requestAnimationFrame(function step(t) {
      const dt = Math.min(100, t - last)
      last = t
      const max = node.scrollWidth - node.clientWidth
      if (max > 0) {
        if (wait > 0) wait -= dt
        else {
          pos = Math.min(max, Math.max(0, pos + (dir * dt * 30) / 1000))
          if (pos === 0 || pos === max) {
            dir = pos === 0 ? 1 : -1
            wait = 2000
          }
        }
        node.scrollLeft = pos
      } else pos = 0
      raf = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(raf)
  })
</script>

{#if compact}
  {#if cards.length}
    <div class="range">
      <span>{fmtDate(lo)}</span>
      <div class="line">
        {#each cards as c (c.id)}<i class="stripe" class:hl={highlight === c.id} style="left:{at(c.date)}%"></i>{/each}
      </div>
      <span>{fmtDate(hi)}</span>
    </div>
  {/if}
{:else}
  <div class="tl" class:vertical class:big bind:this={el}>
    {#each Array(cards.length + 1) as _, slot}
      <button
        class="slot"
        class:sel={selected === slot}
        class:static={!interactive}
        disabled={!interactive}
        onclick={() => onpick?.(slot)}
        aria-label={`Place at position ${slot + 1}`}
      >
        {#if selected === slot}<span class="pin"><Icon name="pin" /></span>{:else if interactive}<span class="plus">+</span>{/if}
        {#if vertical}<span class="bound">{bounds(slot)}</span>{/if}
        {#each marks.filter((m) => m.slot === slot) as m}
          <span class="mark" style="background:{m.color ?? 'var(--text)'}">{m.label}</span>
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
{/if}

<style>
  .tl {
    display: flex;
    align-items: stretch;
    gap: 8px;
    overflow-x: auto;
    flex-wrap: nowrap;
    padding: 8px 4px 12px;
  }
  .tl.vertical {
    flex-direction: column;
    overflow-x: visible;
  }
  .card {
    flex: none;
    background: var(--card);
    border: 1px solid var(--line);
    border-radius: 12px;
    overflow: hidden;
    width: clamp(170px, 15vw, 260px);
    text-align: center;
    animation: pop 0.3s var(--ease);
  }
  .vertical .card {
    width: 100%;
  }
  .card img {
    display: block;
    width: 100%;
    height: clamp(120px, 14vh, 200px);
    object-fit: contain;
    background: var(--bg);
  }
  .big .card {
    width: auto;
    min-width: 100px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .big .card img {
    width: auto;
    max-width: 22vw;
    height: clamp(110px, 20vh, 260px);
    margin: 0 auto;
  }
  .big .d {
    padding: 0.3em;
    font-size: 1rem;
  }
  .big .slot {
    width: 28px;
  }
  .bound {
    font-size: 0.8rem;
    color: var(--muted);
  }
  .range {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-family: var(--mono);
    font-size: 0.75rem;
    color: var(--muted);
    white-space: nowrap;
  }
  .line {
    position: relative;
    flex: 1;
    height: 22px;
    margin: 0 4px;
  }
  .line::before {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    top: 50%;
    height: 2px;
    background: var(--line);
  }
  .stripe {
    position: absolute;
    top: 2px;
    bottom: 2px;
    width: 3px;
    margin-left: -1px;
    border-radius: 2px;
    background: var(--text);
  }
  .stripe.hl {
    background: var(--green);
    width: 5px;
  }
  .vertical .card img {
    display: none;
  }
  .card.hl {
    border-color: var(--green);
    box-shadow: 0 0 0 1px var(--green);
  }
  .d {
    padding: 8px;
    font-family: var(--mono);
    font-size: 0.875rem;
    color: var(--accent);
  }
  .slot {
    flex: none;
    position: relative;
    width: 38px;
    min-height: 52px;
    padding: 0;
    border-radius: 8px;
    background: transparent;
    border: 1px dashed var(--muted);
    color: var(--muted);
    font-size: 1.25rem;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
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
    background: var(--accent);
    border: 1px solid var(--accent);
    color: #1a1306;
  }
  .mark {
    font-size: 0.75rem;
    font-weight: 500;
    color: #1a1306;
    border-radius: 4px;
    padding: 1px 5px;
    white-space: nowrap;
  }
  .votes {
    position: absolute;
    bottom: 100%;
    left: 50%;
    transform: translateX(-50%);
    min-width: 22px;
    background: var(--text);
    color: var(--bg);
    font-size: 0.75rem;
    font-weight: 500;
    border-radius: 4px 4px 0 0;
    display: grid;
    place-items: end center;
    padding-bottom: 1px;
  }
  .vertical .votes {
    display: none;
  }
</style>
