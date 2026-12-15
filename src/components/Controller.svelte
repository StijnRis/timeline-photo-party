<script lang="ts">
  import type { ClientGame } from '../lib/client'
  import { fmtDate } from '../lib/format'
  import Timeline from './Timeline.svelte'
  import Timer from './Timer.svelte'
  import GeoMap from './LazyGeoMap.svelte'
  import { fmtKm } from '../lib/geo'
  import type { LatLon } from '../lib/types'

  let { game }: { game: ClientGame } = $props()
  // svelte-ignore state_referenced_locally
  const ui = game.ui
  const snap = $derived($ui.snap)
  const meId = $derived($ui.me?.id ?? '')
  const me = $derived(snap?.players.find((p) => p.id === meId))
  const isAudience = $derived($ui.me?.role === 'audience')
  const active = $derived(snap?.turn ? snap.players.find((p) => p.id === snap.turn!.activeId) : undefined)
  const iAmActive = $derived(!!snap?.turn && snap.turn.activeId === meId)
  const nm = (id: string) => snap?.players.find((p) => p.id === id)?.name ?? '?'
  const EMOJI = ['😂', '😱', '🔥', '👏', '😍', '🤔']

  const mode = $derived(snap?.settings.gameMode ?? 'timeline')
  const hasTimeline = $derived(mode === 'timeline')
  const cardMap = $derived(mode === 'map')
  const versus = $derived(mode === 'versus')
  const canVersus = $derived(versus && !isAudience && !!me)
  let myPin = $state<LatLon | null>(null)
  const iGuessed = $derived(!!snap?.turn?.guessed.includes(meId))
  /** the active player's cards, shown on the map in map mode */
  const cardMarkers = $derived(
    (active?.cards ?? [])
      .filter((c) => c.gps)
      .map((c) => ({ lat: c.gps!.lat, lon: c.gps!.lon, label: String(new Date(c.date).getFullYear()), color: '#4fd1ff' })),
  )
  const activePin = $derived(snap?.turn?.pin ? [{ ...snap.turn.pin, label: `${active?.name}’s pin`, color: '#ff4fa3' }] : [])

  let mySlot = $state<number | null>(null)
  let myVote = $state<number | null>(null)
  let myChallenge = $state<number | null>(null)
  let lastKey = ''
  let year = $state(new Date().getFullYear() - 3)
  let guessed = $state(false)
  let cool = $state(false)

  // reset local picks when a new turn / phase starts
  $effect(() => {
    const key = `${snap?.turn?.n ?? 0}:${snap?.phase === 'lightning' ? 'L' : ''}`
    if (key !== lastKey) {
      lastKey = key
      mySlot = null
      myVote = null
      myChallenge = null
      guessed = false
      myPin = null
    }
  })

  const iChallenged = $derived(!!snap?.turn?.challenges.some((c) => c.id === meId))
  const canChallenge = $derived(snap?.phase === 'challenge' && !iAmActive && !isAudience && (me?.tokens ?? 0) > 0 && !iChallenged)
  const inLightning = $derived(!!snap?.lightning?.contenders.includes(meId))

  function pickPlace(slot: number) {
    mySlot = slot
    game.send({ t: 'place', slot })
  }
  function pickVote(slot: number) {
    myVote = slot
    game.send({ t: 'vote', slot })
  }
  function react(e: string) {
    if (cool) return
    game.send({ t: 'react', emoji: e })
    cool = true
    setTimeout(() => (cool = false), 700)
  }
  const buzz = (ms = 30) => navigator.vibrate?.(ms)
</script>

{#if !snap}
  <div class="center muted" style="margin:auto">Connecting…</div>
{:else}
  <div class="col" style="flex:1">
    <div class="row" style="justify-content:space-between">
      <b>{me?.name ?? ''}</b>
      {#if !isAudience && me}<span class="tag">{versus ? '' : `⚡ ${me.tokens} tokens · `}🃏 {me.cards.length}/{snap.settings.cardsToWin}</span>{:else}<span
          class="tag"
        >
          👀 spectator
        </span>{/if}
    </div>

    {#if snap.notice}<div class="tag">{snap.notice}</div>{/if}
    {#if snap.paused}
      <div class="panel center" style="border-color:var(--yellow)"><b>⏸ Game paused by the host</b></div>
    {:else if snap.phase === 'turn' && snap.loading}
      <div class="panel center muted">📡 Getting the photo ready… the clock starts when it shows on the big screen.</div>
    {:else if snap.phase === 'turn' && snap.loadError}
      <div class="panel center" style="border-color:var(--red)">⚠️ The host is sorting out a photo problem.</div>
    {/if}

    {#if snap.phase === 'lobby' && snap.preparing}
      <div class="panel col" style="margin:auto 0">
        <h2 class="center">📸 Get ready!</h2>
        <p class="muted center">The host is picking the photos…</p>
        {@render guide()}
      </div>
    {:else if snap.phase === 'lobby'}
      <div class="panel center col" style="margin:auto 0">
        <div style="font-size:2.6rem">🎉</div>
        <h2>You’re in!</h2>
        <p class="muted">{isAudience ? 'Waiting for the game to start. You can vote, react and share photos.' : 'Waiting for the host to start the game.'}</p>
        {#if !isAudience}<div class="col" style="text-align:left">{@render guide()}</div>{/if}
      </div>
    {:else if snap.phase === 'finished'}
      <div class="panel center col">
        <div style="font-size:3rem">🏆</div>
        <h2>{snap.winnerIds.map(nm).join(' & ')} {snap.winnerIds.length > 1 ? 'win' : 'wins'}!</h2>
        {#if snap.winnerIds.includes(meId)}<p>That’s you! 🎉</p>{/if}
      </div>
    {:else if snap.phase === 'lightning'}
      <div class="panel center col">
        <h2>⚡ Lightning round</h2>
        {#if snap.lightning}<Timer paused={snap.paused} ms={snap.lightning.timerMs} at={$ui.at} total={10000} />{/if}
        {#if inLightning}
          <p class="muted">In which year was the photo on the screen taken?</p>
          <div class="row" style="justify-content:center">
            <button class="ghost" onclick={() => (year -= 1)} disabled={guessed}>−</button>
            <input type="number" bind:value={year} style="width:7rem;text-align:center;font-size:1.6rem" disabled={guessed} />
            <button class="ghost" onclick={() => (year += 1)} disabled={guessed}>+</button>
          </div>
          <button
            class="pink big"
            disabled={guessed}
            onclick={() => {
              game.send({ t: 'guess', year })
              guessed = true
              buzz()
            }}
          >
            {guessed ? 'Locked in ✓' : 'Lock in'}
          </button>
        {:else}
          <p class="muted">Tied: {snap.lightning?.contenders.map(nm).join(', ')}. Watch the screen!</p>
        {/if}
      </div>
    {:else if snap.phase === 'lightning-reveal'}
      <div class="panel center col">
        <h2>⚡ {snap.lightning?.reveal ? fmtDate(snap.lightning.reveal.date) : ''}</h2>
        <p>Winner: {snap.lightning?.reveal?.winners.map(nm).join(' & ')}</p>
      </div>
    {:else if snap.turn}
      {#if snap.phase === 'turn'}
        {#if versus}
          <div class="panel col">
            <div class="row" style="justify-content:space-between">
              <h2 style="margin:0">📍 Where was this taken?</h2>
              <Timer ms={snap.turn.timerMs} at={$ui.at} total={snap.settings.turnSeconds * 1000} />
            </div>
            {#if canVersus}{@render mapPanel()}{:else}<p class="muted">Only players can pin the map. Watch the screen!</p>{/if}
          </div>
        {:else if cardMap}
          <div class="panel col">
            <div class="row" style="justify-content:space-between">
              <h2 style="margin:0">{iAmActive ? 'Your turn! 📍 Where was this taken?' : `${active?.name} is pinning…`}</h2>
              <Timer ms={snap.turn.timerMs} at={$ui.at} total={snap.settings.turnSeconds * 1000} />
            </div>
            <p class="muted" style="margin:0">
              {iAmActive
                ? 'Your pin must be closer to the real spot than every card on your map (blue). Tap the map, then lock in.'
                : `Blue dots are ${active?.name}’s cards. Their pin must beat all of them.`}
            </p>
            <GeoMap
              pick={iAmActive}
              value={iAmActive ? myPin : null}
              markers={cardMarkers}
              onpick={(p) => {
                myPin = p
                buzz(20)
              }}
            />
            {#if iAmActive}
              <button
                class="pink big"
                disabled={!myPin}
                onclick={() => {
                  game.send({ t: 'mapguess', lat: myPin!.lat, lon: myPin!.lon })
                  buzz(60)
                }}
              >
                Lock in 📍
              </button>
            {/if}
          </div>
        {:else if iAmActive}
          <div class="panel col">
            <div class="row" style="justify-content:space-between">
              <h2 style="margin:0">Your turn! 👀 Look at the screen</h2>
              <Timer paused={snap.paused} ms={snap.turn.timerMs} at={$ui.at} total={snap.settings.turnSeconds * 1000} />
            </div>
            <p class="muted" style="margin:0">Tap the spot on your timeline where the photo belongs.</p>
            <Timeline
              cards={me?.cards ?? []}
              interactive={!snap.paused && !snap.loading}
              vertical
              selected={mySlot}
              onpick={(s) => {
                pickPlace(s)
                buzz()
              }}
            />
            <button
              class="pink big"
              disabled={mySlot == null || snap.paused || snap.loading}
              onclick={() => {
                game.send({ t: 'lock' })
                buzz(60)
              }}
            >
              Lock in 🔒
            </button>
          </div>
        {:else}
          <div class="panel col">
            <div class="row" style="justify-content:space-between">
              <h3 style="margin:0">{active?.name} is placing a photo…</h3>
              <Timer paused={snap.paused} ms={snap.turn.timerMs} at={$ui.at} total={snap.settings.turnSeconds * 1000} />
            </div>
            <p class="muted" style="margin:0">Where do <i>you</i> think it goes? Your vote shows on the big screen.</p>
            <Timeline
              cards={active?.cards ?? []}
              interactive={!snap.paused && !snap.loading}
              vertical
              selected={myVote}
              onpick={(s) => {
                pickVote(s)
                buzz()
              }}
            />
          </div>
        {/if}
      {:else if snap.phase === 'challenge'}
        <div class="panel col">
          <div class="row" style="justify-content:space-between">
            <h3 style="margin:0">{iAmActive ? 'Locked in! Waiting for challengers…' : `${active?.name} chose a spot`}</h3>
            <Timer paused={snap.paused} ms={snap.turn.timerMs} at={$ui.at} total={snap.settings.challengeSeconds * 1000} />
          </div>
          {#if iAmActive}
            <p class="muted">Others can challenge you.</p>
          {:else if canChallenge}
            <p class="muted" style="margin:0">
              Think it’s wrong? {cardMap
                ? 'Pin where it really is. If your pin beats all their cards (and theirs did not) you steal the card.'
                : 'Pick where it really goes. If you’re right (and they’re wrong) you steal the card.'} A challenge costs 1 token.
            </p>
            {#if cardMap}
              <GeoMap
                pick
                value={myPin}
                markers={[...cardMarkers, ...activePin]}
                onpick={(p) => {
                  myPin = p
                  buzz(20)
                }}
              />
              <button
                class="pink big"
                disabled={myPin == null}
                onclick={() => {
                  game.send({ t: 'mapguess', lat: myPin!.lat, lon: myPin!.lon })
                  buzz(60)
                }}
              >
                ⚡ Challenge!
              </button>
            {:else}
              <Timeline
                cards={active?.cards ?? []}
                interactive={!snap.paused}
                vertical
                selected={myChallenge}
                marks={snap.turn.slot != null ? [{ slot: snap.turn.slot, label: `${active?.name}’s spot`, color: 'var(--pink)' }] : []}
                onpick={(s) => {
                  if (s !== snap.turn!.slot) myChallenge = s
                }}
              />
              <button
                class="pink big"
                disabled={myChallenge == null || snap.paused}
                onclick={() => {
                  game.send({ t: 'challenge', slot: myChallenge! })
                  buzz(60)
                }}
              >
                ⚡ Challenge!
              </button>
            {/if}
          {:else if iChallenged}
            <p style="color:var(--yellow)">⚡ Challenge locked in. Fingers crossed!</p>
          {:else}
            <p class="muted">{isAudience ? 'Only players can challenge.' : 'No tokens left to challenge.'}</p>
          {/if}
        </div>
      {:else if snap.phase === 'reveal' && snap.reveal}
        {@const r = snap.reveal}
        {@const mine = r.map?.guesses.find((g) => g.id === meId)}
        <div class="panel center col">
          {#if versus}
            <div style="font-size:2.6rem">{r.map?.winnerId === meId ? '🎯' : '📍'}</div>
            <h2>{r.map?.winnerId ? `${nm(r.map.winnerId)} was closest!` : 'Nobody pinned the map'}</h2>
          {:else}
            <div style="font-size:2.6rem">{r.correct ? '✅' : r.stolen ? '🏴‍☠️' : '❌'}</div>
            <h2>{fmtDate(r.date)}</h2>
            <p>
              {#if r.correct}{nm(snap.turn.activeId)} got it right!
              {:else if r.stolen}{nm(r.awardedTo ?? '')} stole the card!
              {:else}Nobody got it. The photo is gone.{/if}
            </p>
          {/if}
          {#if cardMap && r.map}
            <p class="muted" style="margin:0">Closest card on the map: {r.map.nearestCardKm != null ? fmtKm(r.map.nearestCardKm) : 'none yet'}</p>
          {/if}
          {#if mine}<p class="muted" style="margin:0">Your pin was {fmtKm(mine.km)} away{r.cardsTo.includes(meId) ? ' 🎉' : ''}.</p>{:else if canVersus}<p
              class="muted"
            >
              You didn’t pin the map this time.
            </p>{/if}
          {#if r.cardsTo.includes(meId)}<p style="color:var(--green)">The card is yours now.</p>{/if}
        </div>
      {/if}
    {/if}

    {#if !isAudience && me && snap.phase !== 'lobby' && !(snap.phase === 'turn' && iAmActive)}
      <div class="panel">
        <div class="muted" style="font-size:.85rem">{hasTimeline ? 'Your timeline' : 'Your cards'}</div>
        <Timeline cards={me.cards} compact />
      </div>
    {/if}

    <div class="row" style="justify-content:center;margin-top:auto">
      {#each EMOJI as e}<button class="ghost" style="font-size:1.4rem;padding:.4em .6em" onclick={() => react(e)} aria-label="React {e}">{e}</button>{/each}
    </div>
  </div>
{/if}

{#snippet mapPanel()}
  {#if iGuessed}
    <p style="color:var(--green);margin:0">
      📍 Pin locked in! {snap?.turn?.guessed.length}/{snap?.players.filter((p) => p.role === 'player' && !p.pending).length} have pinned.
    </p>
  {:else}
    <p class="muted" style="margin:0">Tap the map where you think it was taken. The closest pin wins the card.</p>
    <GeoMap
      pick
      value={myPin}
      onpick={(p) => {
        myPin = p
        buzz(20)
      }}
    />
    <button
      class="pink big"
      disabled={!myPin}
      onclick={() => {
        game.send({ t: 'mapguess', lat: myPin!.lat, lon: myPin!.lon })
        buzz(60)
      }}
    >
      Lock in 📍
    </button>
  {/if}
{/snippet}

{#snippet guide()}
  {#if versus}
    <p>📍 Everybody pins where each photo was taken at the same time. The closest pin wins the card.</p>
  {:else if snap!.settings.gameMode === 'map'}
    <p>📍 Your cards sit on a map. Pin where the new photo was taken: closer to the real spot than all your cards wins it.</p>
  {:else}
    <p>🗓️ Put the photo in the right place on your timeline by date.</p>
  {/if}
  <p>🃏 First to {snap!.settings.cardsToWin} cards wins. You have {snap!.settings.turnSeconds} s per turn.</p>
  {#if !versus}<p>⚡ After someone locks in, spend a token to challenge. If they were wrong and you were right, you steal the card.</p>{/if}
{/snippet}
