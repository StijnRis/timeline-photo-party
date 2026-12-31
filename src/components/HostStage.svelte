<script lang="ts">
  import Icon from './Icon.svelte'
  import { describeNetError, joinLink } from '../lib/net'
  import { HostGame } from '../lib/host'
  import { fmtDate, fmtTime } from '../lib/format'
  import Timeline from './Timeline.svelte'
  import Timer from './Timer.svelte'
  import Qr from './Qr.svelte'
  import GeoMap from './LazyGeoMap.svelte'
  import SettingsForm from './SettingsForm.svelte'
  import { fmtKm } from '../lib/geo'
  import { cardMarkers, PIN_COLOR, revealMarkers } from '../lib/markers'
  import { play, isMuted, setMuted } from '../lib/sound'

  let { game }: { game: HostGame } = $props()
  // svelte-ignore state_referenced_locally
  const ui = game.ui
  const snap = $derived($ui.snap)
  // svelte-ignore state_referenced_locally
  const eng = game.engine
  const byId = $derived(new Map(snap.players.map((p) => [p.id, p])))
  const name = (id: string | null | undefined) => (id ? (byId.get(id)?.name ?? '?') : '')
  const seated = $derived(snap.players.filter((p) => p.role === 'player' && !p.pending))
  const active = $derived(snap.turn ? byId.get(snap.turn.activeId) : undefined)
  const mode = $derived(snap.settings.gameMode)
  const hasTimeline = $derived(mode === 'timeline')
  const cardMap = $derived(mode === 'map')
  const versus = $derived(mode === 'versus')
  /** map modes: the active player's cards, the pin and, on reveal, the real spot */
  const revealMap = $derived(snap.phase === 'reveal' ? (snap.reveal?.map ?? null) : null)
  const mapMarkers = $derived([
    ...(cardMap && active ? cardMarkers(active.cards, snap.reveal?.photoId) : []),
    ...(revealMap
      ? revealMarkers(revealMap, snap.players)
      : cardMap && snap.turn?.pin
        ? [{ ...snap.turn.pin, color: PIN_COLOR, label: `${active?.name ?? ''}’s pin` }]
        : []),
  ])
  const joinUrl = $derived(joinLink(game.code, $ui.fp ?? undefined, $ui.snap.settings.password))
  let showQr = $state(false)
  let confirmEnd = $state(false)
  /** every player's mini timeline runs over the same dates: first to last photo uploaded */
  const span = $derived($ui.stats.minDate != null && $ui.stats.maxDate != null ? { min: $ui.stats.minDate, max: $ui.stats.maxDate } : null)
  let sidebar = $state<'settings' | 'log' | null>(null)
  /** the game is paused while the settings are open, and carries on when they close */
  let pausedForSidebar = false
  function showSidebar(v: typeof sidebar) {
    if (v && !eng.paused) {
      eng.pause()
      pausedForSidebar = eng.paused
    } else if (!v && pausedForSidebar) {
      eng.resume()
      pausedForSidebar = false
    }
    sidebar = v
  }
  let loadingSince = $state(0)
  let loadingFor = $state(0)
  const problems = $derived($ui.log.filter((l) => l.level !== 'info').length)

  $effect(() => {
    if (!snap.loading) {
      loadingSince = 0
      loadingFor = 0
      return
    }
    loadingSince = Date.now()
    const i = setInterval(() => (loadingFor = Math.round((Date.now() - loadingSince) / 1000)), 500)
    return () => clearInterval(i)
  })
  let muted = $state(isMuted())
  let lastPhase = ''
  $effect(() => {
    const ph = snap.phase
    if (ph === lastPhase) return
    const prev = lastPhase
    lastPhase = ph
    if (!prev) return // don't play on first render
    if (ph === 'reveal' && snap.reveal) play(snap.reveal.correct ? 'correct' : 'wrong')
    else if (ph === 'challenge') play('lock')
    else if (ph === 'finished') play('win')
  })
  // auto advance: after a reveal, move on once people had time to look
  $effect(() => {
    if (!snap.settings.autoAdvance || snap.paused || (snap.phase !== 'reveal' && snap.phase !== 'lightning-reveal')) return
    const t = setTimeout(() => eng.advance(), 7000)
    return () => clearTimeout(t)
  })
  const hhmmss = (t: number) => new Date(t).toTimeString().slice(0, 8)

  const marks = $derived(
    snap.phase === 'turn' || snap.phase === 'challenge'
      ? [
          ...(snap.turn?.slot != null && snap.turn.locked ? [{ slot: snap.turn.slot, label: name(snap.turn.activeId), color: 'var(--accent)' }] : []),
          ...(snap.turn?.challenges.map((c) => ({ slot: c.slot, label: name(c.id), color: 'var(--text)' })) ?? []),
        ]
      : snap.phase === 'reveal' && snap.reveal
        ? [
            ...(snap.reveal.slot != null
              ? [{ slot: snap.reveal.slot, label: name(snap.turn?.activeId), color: snap.reveal.correct ? 'var(--green)' : 'var(--red)' }]
              : []),
            ...snap.reveal.challengerResults.map((c) => ({ slot: c.slot, label: name(c.id), color: c.correct ? 'var(--green)' : 'var(--red)' })),
          ]
        : [],
  )
  // while the active player is still choosing, show the pin (only once locked or on reveal)
  const pin = $derived(snap.phase === 'turn' ? (snap.turn?.slot ?? null) : null)
  const ranking = $derived(seated.slice().sort((a, b) => b.cards.length - a.cards.length || b.tokens - a.tokens))

  function key(e: KeyboardEvent) {
    if ((e.key === 'p' || e.key === 'P') && snap.phase !== 'finished' && !(e.target instanceof HTMLInputElement)) return game.togglePause()
    if (
      (e.key === ' ' || e.key === 'Enter') &&
      snap.phase !== 'finished' &&
      !(e.target instanceof HTMLButtonElement) &&
      !(e.target instanceof HTMLInputElement)
    ) {
      e.preventDefault()
      eng.advance()
    }
  }
  /** a new room: forget the finished game, drop its code from the address, and reload to start clean */
  async function newGame() {
    await HostGame.discardSaved()
    history.replaceState(null, '', '#/host')
    location.reload()
  }
  function fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen()
    else document.documentElement.requestFullscreen?.()
  }
</script>

<svelte:window onkeydown={key} />

<div class="stage">
  {#each $ui.reactions as r (r.key)}<span class="react" style="left:{10 + ((r.key.charCodeAt(0) * 7) % 70)}%" title={r.name}>{r.emoji}</span>{/each}

  {#if showQr}
    <div class="panel row" style="position:fixed;right:1rem;top:3.5rem;z-index:5">
      <Qr text={joinUrl} size={180} />
      <div class="code" style="font-size:2rem">{game.code}</div>
    </div>
  {/if}

  {#if snap.phase === 'finished'}
    <div class="panel center col" style="margin:auto;max-width:720px;width:100%">
      <Icon name="trophy" size={48} />
      <h1>{snap.winnerIds.map(name).join(' & ') || 'Nobody'} {snap.winnerIds.length > 1 ? 'win' : 'wins'}</h1>
      {#each ranking as p, i}
        <div class="row" style="justify-content:space-between;font-size:1.3rem">
          <span>{i + 1}. {p.name}</span><b>{p.cards.length} cards</b>
        </div>
      {/each}
      <div class="row" style="justify-content:center">
        <button class="primary" onclick={() => game.playAgain()}>Play again with new photos</button>
        <button class="ghost" onclick={newGame}>New game</button>
      </div>
    </div>
  {:else}
    <main>
      <section class="main col">
        <div class="photo" class:split={revealMap}>
          <div class="ask">
            {#if snap.phase === 'lightning' || snap.phase === 'lightning-reveal'}
              <div class="center">
                <h2>Lightning round: guess the year</h2>
                <div class="muted">Tied: {snap.lightning?.contenders.map(name).join(', ')}</div>
              </div>
            {:else if snap.phase === 'turn'}
              <div class="row" style="justify-content:center;gap:1.5rem">
                {#if active}{#if $ui.avatars[active.id]}<img class="avatar lg" src={$ui.avatars[active.id]} alt="" />{/if}{/if}
                <h2 style="margin:0;font-size:2rem">
                  {#if versus}Where was this photo taken?{:else if cardMap}{active ? `${active.name}, where was this taken?` : 'Waiting…'}{:else}{active
                      ? `${active.name}, where does this go?`
                      : 'Waiting…'}{/if}
                </h2>
                {#if snap.turn}<Timer paused={snap.paused} ms={snap.turn.timerMs} at={$ui.at} total={snap.settings.turnSeconds * 1000} />{/if}
              </div>
            {:else if snap.phase === 'challenge'}
              <div class="row" style="justify-content:center;gap:1.5rem">
                <h2 style="margin:0;font-size:2rem">{versus ? 'Last pins…' : `Think ${active?.name} is wrong? Challenge now`}</h2>
                {#if snap.turn}<Timer paused={snap.paused} ms={snap.turn.timerMs} at={$ui.at} total={snap.settings.challengeSeconds * 1000} />{/if}
              </div>
            {/if}

            {#if versus && (snap.phase === 'turn' || snap.phase === 'challenge') && snap.turn}
              <div class="center muted">
                Pinned {snap.turn.guessed.length}/{seated.length}: {snap.turn.guessed.map(name).join(', ') || 'nobody yet'}
              </div>
            {/if}
          </div>
          {#if $ui.currentUrl}
            <img class="mystery" src={$ui.currentUrl} alt="Mystery card to place on the timeline" />
          {:else if snap.loadError}
            <div class="status err-box">
              <Icon name="alert" size={40} />
              <b>Could not get this photo</b>
              <div>{snap.loadError}</div>
              <div class="row" style="justify-content:center">
                <button onclick={() => eng.retryLoad()}>Try again</button>
                <button class="primary" onclick={() => eng.skipPhoto()}>Use another photo</button>
              </div>
            </div>
          {:else if snap.loading}
            <div class="status">
              <div class="spin"></div>
              <b>Getting the photo{loadingFor ? ` (${loadingFor}s)` : ''}…</b>
              <div class="muted">It is fetched from the phone it came from, the clock starts when it arrives.</div>
              {#if loadingFor >= 6}
                <div class="row" style="justify-content:center">
                  <button class="ghost small" onclick={() => eng.skipPhoto()}>Taking long? Use another photo</button>
                </div>
              {/if}
            </div>
          {:else if snap.notice}
            <div class="status">
              <Icon name="hourglass" size={40} />
              <b>{snap.notice}</b>
              {#if active}<div class="muted">Next up: {active.name}</div>{/if}
              <button class="ghost small" onclick={() => eng.skipTurn()}>Skip {active?.name ?? 'this player'}</button>
            </div>
          {:else}
            <div class="status muted">Preparing…</div>
          {/if}
          {#if revealMap}
            <div class="bigmap"><GeoMap markers={mapMarkers} height="100%" /></div>
          {/if}
          {#if snap.phase === 'reveal' && snap.reveal}
            {@const r = snap.reveal}
            <div class="reveal" class:ok={r.correct} class:steal={r.stolen}>
              <div class="date">{fmtDate(r.date)}</div>
              {#if r.hasTime && r.date != null}<div class="muted">Taken at {fmtTime(r.date)}</div>{/if}
              {#if !versus}
                <div class="verdict">
                  {#if r.correct}Correct. {name(snap.turn?.activeId)} keeps it
                  {:else if r.stolen}{name(r.awardedTo)} steals it
                  {:else}Wrong. The card is gone{/if}
                </div>
              {/if}
              {#if cardMap && r.map}
                <div class="muted">
                  {name(snap.turn?.activeId)}’s pin: {r.map.guesses.find((g) => g.id === snap.turn?.activeId)
                    ? fmtKm(r.map.guesses.find((g) => g.id === snap.turn?.activeId)!.km)
                    : 'none'} · closest card: {r.map.nearestCardKm != null ? fmtKm(r.map.nearestCardKm) : 'none'}
                </div>
              {/if}
              {#if versus}
                <div class="verdict" class:mapv={!r.map?.winnerId} style="color:var(--green)">
                  {#if r.map?.winnerId}{name(r.map.winnerId)} was closest ({fmtKm(r.map.guesses[0].km)}){:else}Nobody pinned the map{/if}
                </div>
              {/if}
              {#if r.faces.length}<div class="muted">In this photo: {r.faces.map(name).join(', ')}</div>{/if}
              {#if r.ownerId}<div class="muted">Shared by {name(r.ownerId)}</div>{/if}
            </div>
          {/if}
          {#if snap.phase === 'lightning-reveal' && snap.lightning?.reveal}
            {@const r = snap.lightning.reveal}
            <div class="reveal ok">
              <div class="date">{fmtDate(r.date)}</div>
              {#each r.guesses as g}<div>{name(g.id)}: {g.diff === Infinity ? 'no guess' : g.year}</div>{/each}
              <div class="verdict">{r.winners.map(name).join(' & ')}</div>
            </div>
          {/if}
          <div class="actions row">
            {#if snap.phase === 'turn' || snap.phase === 'challenge'}
              <button class="ghost" onclick={() => eng.advance()}>{snap.phase === 'turn' && hasTimeline ? 'Lock in now' : 'Reveal now'}</button>
              <button class="ghost" onclick={() => eng.skipTurn()}>Skip turn</button>
            {:else if snap.phase === 'reveal'}
              <button class="primary big" onclick={() => eng.advance()}>Next <Icon name="play" /></button>
            {:else if snap.phase === 'lightning'}
              <button class="ghost" onclick={() => eng.advance()}>Reveal now</button>
            {:else if snap.phase === 'lightning-reveal'}
              <button class="primary big" onclick={() => eng.advance()}>Continue <Icon name="play" /></button>
            {/if}
          </div>
        </div>

        {#if snap.phase === 'lightning'}
          <div class="center muted">
            Guessed: {snap.lightning?.guessed.map(name).join(', ') || 'nobody yet'}
            {#if snap.lightning}<Timer paused={snap.paused} ms={snap.lightning.timerMs} at={$ui.at} total={10000} />{/if}
          </div>
        {/if}

        {#if cardMap && !revealMap && snap.turn && snap.phase !== 'lightning' && snap.phase !== 'lightning-reveal'}
          <div class="panel">
            <div class="muted" style="margin-bottom:.3rem">
              {active?.name}’s map: grey = their cards, the new pin has to be closer to the real spot than all of them
            </div>
            <GeoMap markers={mapMarkers} height="30vh" />
          </div>
        {/if}

        {#if hasTimeline && active && snap.turn && snap.phase !== 'lightning' && snap.phase !== 'lightning-reveal'}
          <div class="panel tlpanel">
            <div class="muted tllabel">{active.name}’s timeline</div>
            <Timeline
              big
              cards={active.cards}
              urls={$ui.urls}
              selected={pin}
              {marks}
              votes={snap.phase === 'turn' ? snap.turn.votes : []}
              highlight={snap.reveal?.cardsTo.includes(active.id) ? snap.reveal.photoId : null}
            />
          </div>
        {/if}

        {#if snap.notice && ($ui.currentUrl || snap.loading)}<div class="tag" style="align-self:center">{snap.notice}</div>{/if}
      </section>

      <aside class="col">
        <div class="toolbar row">
          <button class={snap.paused ? 'primary small' : 'ghost small'} onclick={() => game.togglePause()} title="Pause (P)" aria-label="Pause">
            <Icon name={snap.paused ? 'play' : 'pause'} />
          </button>
          <button class="ghost small" onclick={() => showSidebar(sidebar ? null : 'settings')} title="Settings and log" aria-label="Settings and log">
            <Icon name="sliders" />{#if problems}<Icon name="alert" /> {problems}{/if}
          </button>
          <button class="ghost small" onclick={() => (showQr = !showQr)} title="Join" aria-label="Join"><Icon name="smartphone" /></button>
          <button
            class="ghost small"
            onclick={() => {
              muted = !muted
              setMuted(muted)
              if (!muted) play('lock')
            }}
            title={muted ? 'Unmute sounds' : 'Mute sounds'}
            aria-label={muted ? 'Unmute sounds' : 'Mute sounds'}
          >
            <Icon name={muted ? 'mute' : 'volume'} />
          </button>
          <button class="ghost small" onclick={fullscreen} title="Fullscreen" aria-label="Fullscreen"><Icon name="fullscreen" /></button>
          {#if confirmEnd}
            <button class="primary small" onclick={() => eng.endNow()}>Really end</button>
            <button class="ghost small" onclick={() => (confirmEnd = false)}>Cancel</button>
          {:else}
            <button class="ghost small" onclick={() => (confirmEnd = true)} title="End game" aria-label="End game"><Icon name="stop" /></button>
          {/if}
        </div>
        {#each seated as p (p.id)}
          <div class="panel player" class:act={p.id === snap.turn?.activeId}>
            <div class="row" style="flex-wrap:nowrap">
              {#if $ui.avatars[p.id]}<img class="avatar" src={$ui.avatars[p.id]} alt="" />{:else}<div class="avatar">{p.name[0]}</div>{/if}
              <b class="grow" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{p.name}</b>
              {#if !p.connected}<span class="tag bad">offline</span>{/if}
              {#if hasTimeline}<span class="tag">{p.tokens} tokens</span>{/if}
              <b style="font-size:1.4rem">{p.cards.length}</b>
            </div>
            <Timeline cards={p.cards} urls={$ui.urls} compact {span} highlight={snap.reveal?.cardsTo.includes(p.id) ? snap.reveal.photoId : null} />
          </div>
        {/each}
        {#if snap.players.some((p) => p.role === 'audience' && !p.pending)}
          <div class="muted center">{snap.players.filter((p) => p.role === 'audience' && !p.pending).length} watching</div>
        {/if}
      </aside>
    </main>
  {/if}

  {#if snap.paused}
    <div class="pause" role="alertdialog" aria-label="Game paused">
      <Icon name="pause" size={48} />
      <h1>Paused</h1>
      <button class="primary big" onclick={() => game.togglePause()}><Icon name="play" /> Resume</button>
    </div>
  {/if}

  {#if sidebar}
    <aside class="side panel" aria-label="Settings and log">
      <div class="row" style="flex-wrap:nowrap">
        <button class={sidebar === 'settings' ? 'primary small' : 'ghost small'} onclick={() => showSidebar('settings')}>
          <Icon name="sliders" /> Settings
        </button>
        <button class={sidebar === 'log' ? 'primary small' : 'ghost small'} onclick={() => showSidebar('log')}>
          <Icon name="list" /> Log{#if problems}
            <Icon name="alert" /> {problems}{/if}
        </button>
        <span class="grow"></span>
        <button class="ghost small" onclick={() => showSidebar(null)} aria-label="Close"><Icon name="x" /></button>
      </div>
      {#if sidebar === 'settings'}
        <div class="row">
          <b class="code">{game.code}</b>
          <span class="tag">Turn {snap.turn?.n ?? '–'}</span>
          <span class="tag">{snap.deckRemaining} photos left</span>
          <span class="tag">{mode === 'versus' ? 'map versus' : mode === 'map' ? 'map' : 'timeline'}</span>
          <span class="tag">first to {snap.settings.cardsToWin} cards</span>
        </div>
        <div class="muted" style="font-size:.8rem">The game is paused while this is open. Some settings only affect the next turn or photo.</div>
        <SettingsForm {game} />
      {:else}
        <div class="muted" style="font-size:.8rem">
          Signalling server: {$ui.net}{$ui.netDetail ? ` (${describeNetError($ui.netDetail)} [${$ui.netDetail}])` : ''} · players online: {seated.filter(
            (p) => p.connected,
          ).length}/{seated.length}
        </div>
        {#each [...$ui.log].reverse() as l}
          <div class="line {l.level}"><span class="muted">{hhmmss(l.at)}</span> {l.msg}</div>
        {:else}
          <div class="muted">Nothing yet.</div>
        {/each}
      {/if}
    </aside>
  {/if}
</div>

<style>
  .stage {
    height: 100dvh;
    overflow: hidden;
    padding: 0.6rem;
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }
  .toolbar {
    flex-wrap: nowrap;
    gap: 0.3rem;
    justify-content: flex-end;
  }
  .ask {
    position: absolute;
    inset: 0 0 auto 0;
    z-index: 2;
    padding: 0.8rem 1rem 2.5rem;
    background: linear-gradient(var(--bg), transparent);
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    align-items: center;
    pointer-events: none;
  }
  .actions {
    position: absolute;
    right: 0.8rem;
    bottom: 0.8rem;
    z-index: 3;
    justify-content: flex-end;
  }
  /* readable on top of any photo or map */
  .actions :global(button.ghost) {
    background: var(--raised);
  }
  .photo.split .actions {
    bottom: 1.8rem;
  }
  .tlpanel {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }
  .tlpanel > :global(.tl) {
    flex: 1;
    min-width: 0;
  }
  .tllabel {
    writing-mode: vertical-rl;
    transform: rotate(180deg);
    white-space: nowrap;
    flex: none;
    font-size: 0.85rem;
  }
  main {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 300px;
    gap: 1rem;
    flex: 1;
    min-height: 0;
  }
  main > aside {
    overflow-y: auto;
    min-height: 0;
    scrollbar-width: none;
  }
  .main {
    min-height: 0;
    gap: 0.5rem;
  }
  .main {
    min-width: 0;
  }
  @media (max-width: 1000px) {
    .stage {
      height: auto;
      min-height: 100dvh;
      overflow: visible;
    }
    main {
      grid-template-columns: 1fr;
    }
    .photo {
      min-height: 45vh;
    }
  }
  .photo {
    position: relative;
    display: grid;
    place-items: center;
    background: var(--card);
    border-radius: 16px;
    overflow: hidden;
    min-height: 0;
    flex: 1;
  }
  .photo img.mystery {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }
  /* map reveal: the photo and the result on the left, the map large beside it */
  .bigmap {
    position: absolute;
    inset: 0 0 0 36%;
  }
  .photo.split img.mystery {
    width: 36%;
    object-position: top;
  }
  .photo.split .reveal {
    right: 64%;
  }
  .photo.split .date {
    font-size: clamp(1.6rem, 3vw, 2.6rem);
  }
  @media (max-width: 700px) {
    .photo.split {
      min-height: 80vh;
    }
    .bigmap {
      inset: 50% 0 0 0;
    }
    .photo.split img.mystery {
      width: 100%;
      height: 50%;
    }
    .photo.split .reveal {
      inset: auto 0 50% 0;
    }
  }
  .stage :global(.tl) {
    scrollbar-width: none;
  }
  .stage :global(.tl.big .card img) {
    height: clamp(90px, 16vh, 220px);
  }
  .stage :global(.panel) {
    padding: 0.6rem;
  }
  .status {
    padding: 1rem;
    text-align: center;
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    align-items: center;
    max-width: 560px;
  }
  .err-box {
    color: var(--text);
  }
  .err-box > div:nth-child(3) {
    color: var(--red);
  }
  .spin {
    width: 48px;
    height: 48px;
    border-radius: 50%;
    border: 3px solid var(--line);
    border-top-color: var(--accent);
    animation: spin 1s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .pause {
    position: fixed;
    inset: 0;
    background: color-mix(in srgb, var(--bg) 92%, transparent);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1rem;
    z-index: 20;
  }
  .side {
    position: fixed;
    right: 0;
    top: 0;
    bottom: 0;
    width: min(440px, 100vw);
    border-radius: 16px 0 0 16px;
    overflow-y: auto;
    z-index: 30;
    font-size: 0.85rem;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    background: var(--raised);
  }
  .side :global(.field label) {
    font-size: 0.85rem;
  }
  .line.warn {
    color: var(--accent);
  }
  .line.error {
    color: var(--red);
  }

  .reveal {
    position: absolute;
    inset: auto 0 0 0;
    padding: 1rem;
    text-align: center;
    background: linear-gradient(transparent, var(--bg) 40%);
    animation: pop 0.3s var(--ease);
  }
  .date {
    font-family: var(--mono);
    font-size: clamp(2rem, 5vw, 3.4rem);
    font-weight: 500;
    color: var(--accent);
  }
  .verdict {
    font-size: 1.4rem;
    font-weight: 500;
    color: var(--red);
  }
  .reveal.ok .verdict {
    color: var(--green);
  }
  .reveal.steal .verdict {
    color: var(--accent);
  }
  .player.act {
    border-color: var(--accent);
  }
  .player {
    padding: 0.7rem;
  }
  .react {
    position: fixed;
    bottom: 10vh;
    font-size: 3rem;
    animation: floatup 4s ease-out forwards;
    pointer-events: none;
    z-index: 9;
  }
</style>
