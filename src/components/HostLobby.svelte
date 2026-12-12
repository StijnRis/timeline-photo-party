<script lang="ts">
  import { joinLink } from '../lib/net'
  import type { HostGame } from '../lib/host'
  import type { GameMode, PhotoMode } from '../lib/types'
  import Qr from './Qr.svelte'

  let { game }: { game: HostGame } = $props()
  const ui = game.ui
  const s = $derived($ui.snap.settings)
  const joinUrl = $derived(joinLink(game.code, $ui.fp ?? undefined))
  let showSettings = $state(false)
  let copied = $state(false)
  const players = $derived($ui.snap.players.filter((p) => p.role === 'player'))
  const audience = $derived($ui.snap.players.filter((p) => p.role === 'audience'))
  const pending = $derived($ui.snap.players.filter((p) => p.pending))
  const ix = $derived($ui.index)

  async function copy() {
    await navigator.clipboard?.writeText(joinUrl)
    copied = true
    setTimeout(() => (copied = false), 1500)
  }
  function pickFolder(e: Event) {
    const files = Array.from((e.target as HTMLInputElement).files ?? [])
    if (files.length) game.indexLibrary(files)
  }
  const num = (k: keyof typeof s) => (e: Event) => game.setSettings({ [k]: Number((e.target as HTMLInputElement).value) })
  const eta = $derived.by(() => {
    if (!ix.running || ix.done < 5) return ''
    const per = (Date.now() - ix.startedAt) / ix.done
    const sec = Math.round((per * (ix.total - ix.done)) / 1000)
    return sec > 60 ? `~${Math.round(sec / 60)} min left` : `~${sec}s left`
  })
</script>

<div class="wrap col">
  <div class="row" style="justify-content:space-between">
    <h1 style="margin:0">📸 Timeline Photo Party</h1>
    <span class="tag" class:ok={$ui.net === 'ready'} class:bad={$ui.net === 'error'}>
      {$ui.net === 'ready' ? 'Room open' : $ui.net === 'error' ? 'Connection problem' : 'Opening room…'}
    </span>
  </div>

  <div class="panel row" style="gap:1.5rem">
    <Qr text={joinUrl} size={200} />
    <div class="col grow">
      <div class="muted">Scan the code, or go to this page and enter the room code (scanning also verifies this screen)</div>
      <div class="code" style="font-size:3.2rem">{game.code}</div>
      <div class="row">
        <button class="ghost small" onclick={copy}>{copied ? '✓ Copied' : 'Copy join link'}</button>
        <span class="muted" style="font-size:.8rem;word-break:break-all">{joinUrl}</span>
      </div>
    </div>
  </div>

  {#if pending.length}
    <div class="panel col" style="border-color:var(--yellow)">
      <b>Join requests</b>
      {#each pending as p}
        <div class="row">
          {#if $ui.avatars[p.id]}<img class="avatar" src={$ui.avatars[p.id]} alt="" />{:else}<div class="avatar">{p.name[0]}</div>{/if}
          <span class="grow"><b>{p.name}</b> <span class="tag">{p.role === 'audience' ? 'spectator' : 'player'}</span></span>
          <button class="green small" onclick={() => game.approve(p.id, true)}>Let in</button>
          <button class="ghost small" onclick={() => game.approve(p.id, false)}>Decline</button>
        </div>
      {/each}
    </div>
  {/if}

  <div class="panel col">
    <h3>Players ({players.filter((p) => !p.pending).length})</h3>
    {#each players.filter((p) => !p.pending) as p}
      <div class="row">
        {#if $ui.avatars[p.id]}<img class="avatar" src={$ui.avatars[p.id]} alt="" />{:else}<div class="avatar">{p.name[0]}</div>{/if}
        <span class="grow"><b>{p.name}</b></span>
        <span class="tag" class:ok={p.connected} class:bad={!p.connected}>{p.connected ? 'online' : 'offline'}</span>
        <span class="tag">📷 {p.photosReady}/{s.photosPerPlayer}</span>
        <button class="ghost small" onclick={() => game.kick(p.id)} aria-label="Remove {p.name}">✕</button>
      </div>
    {:else}
      <div class="muted">Waiting for players to join…</div>
    {/each}
    {#if audience.filter((a) => !a.pending).length}
      <div class="muted">👀 {audience.filter((a) => !a.pending).length} spectator(s): {audience.filter((a) => !a.pending).map((a) => a.name).join(', ')}</div>
    {/if}
  </div>

  <div class="panel col">
    <h3>Photos</h3>
    <div class="muted">
      <b>{$ui.playerPhotos}</b> from players’ phones (each player picks their own on their phone) ·
      <b>{$ui.libraryCount}</b> from the folder
    </div>
    <label class="row" style="gap:.6rem">
      <input type="checkbox" checked={s.allowFileDates} onchange={(e) => game.setSettings({ allowFileDates: (e.target as HTMLInputElement).checked })} />
      Use the file’s modified date when a photo has no EXIF date (set before loading a folder)
    </label>
    <div class="row">
      <label class="btn" style="cursor:pointer">
        📁 Load a photo folder (USB stick)
        <!-- svelte-ignore a11y_consider_explicit_label -->
        <input type="file" multiple webkitdirectory style="display:none" onchange={pickFolder} />
      </label>
      <label class="btn ghost" style="cursor:pointer;background:transparent;color:var(--text);border:2px solid var(--line)">
        🖼️ Pick individual photos
        <input type="file" multiple accept="image/*" style="display:none" onchange={pickFolder} />
      </label>
      {#if ix.running}<button class="ghost small" onclick={() => game.cancelIndex()}>Stop</button>{/if}
    </div>
    {#if ix.total}
      <div class="bar"><i style="width:{(ix.done / ix.total) * 100}%"></i></div>
      <div class="muted" style="font-size:.85rem">
        {ix.running ? 'Indexing' : 'Indexed'} {ix.done}/{ix.total} {eta}
        · {$ui.libraryCount} usable{ix.skipped ? ` · ${ix.skipped} skipped (no date or unreadable)` : ''}
        · {ix.faces ? 'face recognition on' : 'face recognition unavailable'}
      </div>
    {/if}
    <div class="muted" style="font-size:.8rem">
      Everything is analysed in this browser. Face data is only kept in memory (only the date index is cached locally in this browser so a second run is fast).
    </div>
  </div>

  <div class="panel col">
    <div class="row" style="justify-content:space-between">
      <h3 style="margin:0">Game settings</h3>
      <button class="ghost small" onclick={() => (showSettings = !showSettings)}>{showSettings ? 'Hide' : 'Show'}</button>
    </div>
    <div>
      <label for="gm">Game mode</label>
      <select id="gm" value={s.gameMode} onchange={(e) => game.setSettings({ gameMode: (e.target as HTMLSelectElement).value as GameMode })}>
        <option value="timeline">🗓️ Timeline: place the photo by date</option>
        <option value="map">📍 Map: your cards sit on a map, pin the new one closer than all of them</option>
        <option value="versus">📍 Map versus: everybody pins at once, closest wins</option>
      </select>
      {#if s.gameMode !== 'timeline'}
        <div class="muted" style="font-size:.85rem;margin-top:.3rem">Map modes only use photos with GPS location data (EXIF). Photos without one are skipped.</div>
      {/if}
    </div>
    <div class="row">
      <div class="grow">
        <label for="mode">Which photos does a player get?</label>
        <select id="mode" value={s.photoMode} onchange={(e) => game.setSettings({ photoMode: (e.target as HTMLSelectElement).value as PhotoMode })}>
          <option value="mixed">A mix (sometimes you’re in it)</option>
          <option value="never-self">Never my own photos</option>
          <option value="always-self">Always photos I’m in</option>
        </select>
      </div>
      <div style="width:150px">
        <label for="win">Cards to win</label>
        <input id="win" type="number" min="3" max="30" value={s.cardsToWin} onchange={num('cardsToWin')} />
      </div>
    </div>
    {#if showSettings}
      <div class="row">
        <div class="grow"><label for="ts">Seconds to place</label><input id="ts" type="number" min="5" max="120" value={s.turnSeconds} onchange={num('turnSeconds')} /></div>
        <div class="grow"><label for="cs">Challenge window (s, 0 = off)</label><input id="cs" type="number" min="0" max="60" value={s.challengeSeconds} onchange={num('challengeSeconds')} /></div>
        <div class="grow"><label for="tk">Challenge tokens</label><input id="tk" type="number" min="0" max="10" value={s.tokens} onchange={num('tokens')} /></div>
      </div>
      <div class="row">
        <div class="grow"><label for="sc">Starting cards</label><input id="sc" type="number" min="1" max="3" value={s.startingCards} onchange={num('startingCards')} /></div>
        <div class="grow"><label for="gap">Avoid photos within … days of a card</label><input id="gap" type="number" min="0" max="60" value={s.minGapDays} onchange={num('minGapDays')} /></div>
        <div class="grow"><label for="pp">Photos per player</label><input id="pp" type="number" min="3" max="30" value={s.photosPerPlayer} onchange={num('photosPerPlayer')} /></div>
      </div>
      <div class="row">
        <div class="grow"><label for="ld">Photos used from the folder</label><input id="ld" type="number" min="20" max="1000" value={s.libraryDeckSize} onchange={num('libraryDeckSize')} /></div>
        <div class="grow"><label for="ft">Face match threshold ({s.faceThreshold})</label><input id="ft" type="range" min="0.3" max="0.8" step="0.01" value={s.faceThreshold} oninput={num('faceThreshold')} /></div>
      </div>
      <div class="row">
        <label class="row"><input type="checkbox" checked={s.allowAudience} onchange={(e) => game.setSettings({ allowAudience: (e.target as HTMLInputElement).checked })} /> Allow spectators</label>
        <label class="row"><input type="checkbox" checked={s.requireApproval} onchange={(e) => game.setSettings({ requireApproval: (e.target as HTMLInputElement).checked })} /> I approve every join request</label>
        <div class="grow"><label for="pw">Room password (optional)</label><input id="pw" value={s.password} oninput={(e) => game.setSettings({ password: (e.target as HTMLInputElement).value })} placeholder="none" /></div>
      </div>
    {/if}
  </div>

  {#if $ui.error}<div class="err">{$ui.error}</div>{/if}
  <button class="pink big" disabled={$ui.starting || !players.filter((p) => !p.pending).length} onclick={() => game.startGame()}>
    {$ui.starting ? 'Preparing photos…' : '🎉 Start the game'}
  </button>
</div>
