<script lang="ts">
  import Icon from './Icon.svelte'
  import type { CardPub } from '../lib/types'
  import { fmtDate } from '../lib/format'

  let {
    cards,
    urls = {},
    places = {},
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
    /** town by card id */
    places?: Record<string, string>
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

  /** compact: a line from the first to the last date with a stripe per dated card */
  const dates = $derived(cards.flatMap((c) => (c.date == null ? [] : [c.date])))
  const lo = $derived(span?.min ?? Math.min(...dates))
  const hi = $derived(span?.max ?? Math.max(...dates))
  const at = (d: number) => (hi > lo ? ((d - lo) / (hi - lo)) * 100 : 50)

  /** vertical (phones): say in words what each gap means */
  function bounds(slot: number) {
    if (!cards.length) return 'Put it here'
    if (slot === 0) return `Older than ${fmtDate(cards[0].date)}`
    if (slot === cards.length) return `Newer than ${fmtDate(cards[slot - 1].date)}`
    return `Between ${fmtDate(cards[slot - 1].date)} and ${fmtDate(cards[slot].date)}`
  }

  /**
   * Big screen: keep what matters in the middle (the card just won, the chosen gap, a challenger's mark);
   * otherwise, when the cards do not fit, drift slowly back and forth.
   */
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
      const focus = node.querySelector('.card.hl') ?? node.querySelector('.slot.sel') ?? node.querySelector('.mark')
      if (max > 0) {
        if (focus) {
          const box = focus.getBoundingClientRect()
          const off = box.left + box.width / 2 - (node.getBoundingClientRect().left + node.clientWidth / 2)
          pos = Math.min(max, Math.max(0, node.scrollLeft + off * Math.min(1, dt / 150)))
          wait = 2000
        } else if (wait > 0) wait -= dt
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
  {#if dates.length}
    <div class="range">
      <span>{fmtDate(lo)}</span>
      <div class="line">
        {#each cards as c (c.id)}{#if c.date != null}<i class="stripe" class:hl={highlight === c.id} style="left:{at(c.date)}%"></i>{/if}{/each}
      </div>
      <span>{fmtDate(hi)}</span>
    </div>
  {/if}
{:else}
  <div class="tl" class:vertical class:big bind:this={el}>
    {#if vertical}<div class="end">Oldest</div>{/if}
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
          {#if places[c.id]}<div class="where">{places[c.id]}</div>{/if}
        </div>
      {/if}
    {/each}
    {#if vertical}<div class="end">Newest</div>{/if}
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
    font-size: 0.95rem;
    text-align: left;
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
  /* phones: one time axis from oldest (top) to newest, cards are dots on it and the gaps are the buttons */
  .tl.vertical {
    position: relative;
    gap: 6px;
    padding: 0;
  }
  .vertical::before {
    content: '';
    position: absolute;
    left: 9px;
    top: 10px;
    bottom: 10px;
    width: 2px;
    background: var(--line);
  }
  .end {
    position: relative;
    padding-left: 32px;
    font-size: 0.85rem;
    color: var(--muted);
  }
  .end::before,
  .vertical .card::before {
    content: '';
    position: absolute;
    left: 5px;
    top: 50%;
    width: 10px;
    height: 10px;
    margin-top: -5px;
    border-radius: 50%;
    background: var(--muted);
  }
  .vertical .card {
    position: relative;
    border: 0;
    background: none;
    border-radius: 0;
    overflow: visible;
    text-align: left;
    padding-left: 32px;
    animation: none;
  }
  .vertical .card::before {
    background: var(--accent);
    width: 14px;
    height: 14px;
    left: 3px;
    margin-top: -7px;
  }
  .vertical .card img {
    display: none;
  }
  .vertical .d {
    padding: 2px 0;
    font-size: 1.15rem;
  }
  .card.hl {
    border-color: var(--green);
    box-shadow: 0 0 0 1px var(--green);
  }
  .where {
    font-size: 0.8rem;
    color: var(--text2);
    padding: 0 8px 6px;
    max-width: 22vw;
    margin: 0 auto;
  }
  .vertical .where {
    padding: 0 0 4px;
    max-width: none;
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
    margin-left: 32px;
    width: calc(100% - 32px);
    min-height: 48px;
    flex-direction: row;
    justify-content: flex-start;
    gap: 10px;
    padding: 8px 12px;
  }
  .vertical .slot.static {
    min-height: 24px;
    padding: 0 12px;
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
