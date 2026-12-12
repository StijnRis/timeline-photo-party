<script lang="ts">
  import { joinLink } from '../lib/net'
  import type { HostGame } from '../lib/host'
  import type { GameMode, PhotoMode } from '../lib/types'
  import { fmtMonth } from '../lib/format'
  import Qr from './Qr.svelte'

  let { game }: { game: HostGame } = $props()
  const ui = game.ui
  const s = $derived($ui.snap.settings)
  const joinUrl = $derived(joinLink(game.code, $ui.fp ?? undefined))
  let copied = $state(false)
  const players = $derived($ui.snap.players.filter((p) => p.role === 'player' && !p.pending))
  const audience = $derived($ui.snap.players.filter((p) => p.role === 'audience' && !p.pending))
  const pending = $derived($ui.snap.players.filter((p) => p.pending))
  const ix = $derived($ui.index)
  const st = $derived($ui.stats)
  const maxYear = $derived(Math.max(1, ...st.byYear.map((y) => y.count)))
  const nameOf = (id: string) => (id === 'library' ? '📁 Folder' : ($ui.snap.players.find((p) => p.id === id)?.name ?? '?'))
  const sources = $derived(Object.entries(st.bySource).sort((a, b) => b[1].count - a[1].count))
  const hhmm = (t: number) => new Date(t).toTimeString().slice(0, 8)

  async function copy() {
    await navigator.clipboard?.writeText(joinUrl)
    copied = true
    setTimeout(() => (copied = false), 1500)
  }
  function pickFolder(e: Event) {
    const input = e.target as HTMLInputElement
    const files = Array.from(input.files ?? [])
    if (files.length) game.indexLibrary(files)
    input.value = ''
  }
  const num = (k: keyof typeof s) => (e: Event) => game.setSettings({ [k]: Number((e.target as HTMLInputElement).value) })
  const eta = $derived.by(() => {
    if (!ix.running || ix.done < 5) return ''
    const per = (Date.now() - ix.startedAt) / ix.done
    const sec = Math.round((per * (ix.total - ix.done)) / 1000)
    return sec > 60 ? `~${Math.round(sec / 60)} min left` : `~${sec}s left`
  })
  const modeText: Record<PhotoMode, string> = {
    mixed: 'Most photos are random, some are photos you are in.',
    'never-self': 'You never get photos you uploaded or are in.',
    'always-self': 'You only get photos you are in (needs selfies to work well, ideally 3).',
  }
</script>

<div class="wrap col">
  <div class="row" style="justify-content:space-between">
    <h1 style="margin:0">📸 Timeline Photo Party</h1>
    <div class="row">
      <span class="tag" class:ok={$ui.net === 'ready'} class:bad={$ui.net === 'error'}>
        {$ui.net === 'ready' ? 'Room open' : $ui.net === 'error' ? `Connection problem ${$ui.netDetail}` : 'Opening room…'}
      </span>
    </div>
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
    <h3>Players ({players.length})</h3>
    {#each players as p}
      <div class="row">
        {#if $ui.avatars[p.id]}<img class="avatar" src={$ui.avatars[p.id]} alt="" />{:else}<div class="avatar">{p.name[0]}</div>{/if}
        <span class="grow"><b>{p.name}</b></span>
        <span class="tag" class:ok={p.connected} class:bad={!p.connected}>{p.connected ? 'online' : 'offline'}</span>
        <span class="tag">📷 {p.photosReady} photos</span>
        <button class="ghost small" onclick={() => game.kick(p.id)} aria-label="Remove {p.name}">✕</button>
      </div>
    {:else}
      <div class="muted">Waiting for players to join…</div>
    {/each}
    {#if audience.length}<div class="muted">👀 {audience.length} spectator(s): {audience.map((a) => a.name).join(', ')}</div>{/if}
  </div>

  <div class="panel col">
    <div class="row" style="justify-content:space-between">
      <h3 style="margin:0">Photos</h3>
      <div class="row">
        <label class="btn small" style="cursor:pointer">
          📁 Load a photo folder
          <input type="file" multiple webkitdirectory style="display:none" onchange={pickFolder} />
        </label>
        <label class="btn small ghost" style="cursor:pointer;background:transparent;color:var(--text);border:2px solid var(--line)">
          🖼️ Pick photos
          <input type="file" multiple accept="image/*" style="display:none" onchange={pickFolder} />
        </label>
        {#if ix.running}<button class="ghost small" onclick={() => game.cancelIndex()}>Stop</button>{/if}
      </div>
    </div>
    <div class="muted" style="font-size:.85rem">
      Players add photos on their phones. Only dates and small previews come to this screen, the full photo is fetched from the phone when it is played.
    </div>

    {#if ix.total}
      <div class="bar"><i style="width:{(ix.done / ix.total) * 100}%"></i></div>
      <div class="muted" style="font-size:.85rem">
        {ix.running ? 'Indexing folder' : 'Folder indexed'} {ix.done}/{ix.total} {eta}
        · {$ui.libraryCount} usable{ix.skipped ? ` · ${ix.skipped} skipped (no date or unreadable)` : ''}
        · {ix.faces ? 'face recognition on' : 'face recognition unavailable'}
      </div>
    {/if}

    <div class="tiles">
      <div class="tile"><b>{st.total}</b><span>photos shared</span></div>
      <div class="tile"><b>{st.dated}</b><span>with a date</span></div>
      <div class="tile"><b>{st.withFaces}</b><span>with faces</span></div>
      <div class="tile"><b>{st.minDate != null && st.maxDate != null ? `${new Date(st.minDate).getFullYear()}–${new Date(st.maxDate).getFullYear()}` : '–'}</b><span>time span</span></div>
    </div>

    {#if st.byYear.length}
      <div>
        <div class="muted" style="font-size:.85rem;margin-bottom:.3rem">Photos per year</div>
        <div class="chart" role="img" aria-label="Photos per year">
          {#each st.byYear as y}
            <div class="colbar" title="{y.year}: {y.count}">
              <i style="height:{Math.max(y.count ? 4 : 0, (y.count / maxYear) * 100)}%"></i>
              <small>{st.byYear.length > 14 ? String(y.year).slice(2) : y.year}</small>
            </div>
          {/each}
        </div>
      </div>
    {/if}

    {#if sources.length}
      <table>
        <thead><tr><th>From</th><th>Photos</th><th>Dated</th><th>Faces</th><th>Span</th><th>Appears in</th></tr></thead>
        <tbody>
          {#each sources as [id, v]}
            <tr>
              <td>{nameOf(id)}</td>
              <td>{v.count}</td>
              <td>{v.dated}</td>
              <td>{v.faces}</td>
              <td>{v.minDate != null && v.maxDate != null ? `${fmtMonth(v.minDate)} → ${fmtMonth(v.maxDate)}` : '–'}</td>
              <td>{id === 'library' ? '' : (st.appearances[id] ?? 0)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
      <div class="muted" style="font-size:.75rem">“Appears in” = photos (from everyone) that contain this player’s face, based on their selfies.</div>
    {:else}
      <div class="muted">No photos yet.</div>
    {/if}
  </div>

  <div class="panel col">
    <h3 style="margin:0">Game settings</h3>

    <fieldset>
      <legend>🎮 Rules</legend>
      <div class="grid">
        <div class="field wide">
          <label for="gm">Game mode</label>
          <select id="gm" value={s.gameMode} onchange={(e) => game.setSettings({ gameMode: (e.target as HTMLSelectElement).value as GameMode })}>
            <option value="timeline">🗓️ Timeline: place the photo by date</option>
            <option value="map">📍 Map: your cards sit on a map, pin the new one closer than all of them</option>
            <option value="versus">📍 Map versus: everybody pins at once, closest wins</option>
          </select>
          {#if s.gameMode !== 'timeline'}<small>Map modes only use photos with GPS location data (EXIF). Photos without one are skipped.</small>{/if}
        </div>
        <div class="field wide">
          <label for="mode">Which photos does a player get?</label>
          <select id="mode" value={s.photoMode} onchange={(e) => game.setSettings({ photoMode: (e.target as HTMLSelectElement).value as PhotoMode })}>
            <option value="mixed">A mix</option>
            <option value="never-self">Never my own</option>
            <option value="always-self">Always photos I’m in</option>
          </select>
          <small>{modeText[s.photoMode]}</small>
        </div>
        <div class="field"><label for="win">Cards to win</label><input id="win" type="number" min="3" max="30" value={s.cardsToWin} onchange={num('cardsToWin')} /><small>First to this many wins.</small></div>
        <div class="field"><label for="sc">Starting cards</label><input id="sc" type="number" min="1" max="3" value={s.startingCards} onchange={num('startingCards')} /><small>Anchor photos with the date visible.</small></div>
        <div class="field"><label for="ts">Seconds to place</label><input id="ts" type="number" min="5" max="120" value={s.turnSeconds} onchange={num('turnSeconds')} /><small>Starts when the photo appears.</small></div>
        <div class="field"><label for="cs">Challenge window (s)</label><input id="cs" type="number" min="0" max="60" value={s.challengeSeconds} onchange={num('challengeSeconds')} /><small>0 turns challenges off.</small></div>
        <div class="field"><label for="tk">Challenge tokens</label><input id="tk" type="number" min="0" max="10" value={s.tokens} onchange={num('tokens')} /><small>Per player, one per challenge.</small></div>
      </div>
    </fieldset>

    <fieldset>
      <legend>🖼️ Photos</legend>
      <div class="grid">
        <div class="field"><label for="ld">Photos in the game</label><input id="ld" type="number" min="10" max="2000" value={s.deckSize} onchange={num('deckSize')} /><small>Picked from everything shared: varied dates, no duplicates, balanced between people.</small></div>
        <div class="field"><label for="gap">Keep apart (days)</label><input id="gap" type="number" min="0" max="60" value={s.minGapDays} onchange={num('minGapDays')} /><small>Avoid photos this close in date to a card you have.</small></div>
        <div class="field"><label for="ft">Face match: {s.faceThreshold.toFixed(2)}</label><input id="ft" type="range" min="0.3" max="0.8" step="0.01" value={s.faceThreshold} oninput={(e) => { num('faceThreshold')(e); game.refreshStats() }} /><small>Lower finds more faces but makes mistakes.</small></div>
        <label class="field check"><input type="checkbox" checked={s.allowFileDates} onchange={(e) => game.setSettings({ allowFileDates: (e.target as HTMLInputElement).checked })} /> <span>Use file date when a folder photo has no EXIF date<small>Set before loading the folder.</small></span></label>
      </div>
    </fieldset>

    <fieldset>
      <legend>🔒 Room</legend>
      <div class="grid">
        <label class="field check"><input type="checkbox" checked={s.requireApproval} onchange={(e) => game.setSettings({ requireApproval: (e.target as HTMLInputElement).checked })} /> <span>I approve every join request<small>Keeps strangers out.</small></span></label>
        <label class="field check"><input type="checkbox" checked={s.allowAudience} onchange={(e) => game.setSettings({ allowAudience: (e.target as HTMLInputElement).checked })} /> <span>Allow spectators<small>They can vote and react.</small></span></label>
        <div class="field"><label for="pw">Room password</label><input id="pw" value={s.password} oninput={(e) => game.setSettings({ password: (e.target as HTMLInputElement).value })} placeholder="none" /><small>Optional extra lock.</small></div>
      </div>
    </fieldset>
  </div>

  {#if $ui.log.length}
    <details class="panel">
      <summary>Event log ({$ui.log.length})</summary>
      {#each [...$ui.log].reverse().slice(0, 30) as l}
        <div style="font-size:.85rem;color:{l.level === 'error' ? 'var(--red)' : l.level === 'warn' ? 'var(--yellow)' : 'var(--muted)'}">{hhmm(l.at)} {l.msg}</div>
      {/each}
    </details>
  {/if}

  {#if $ui.error}<div class="err">{$ui.error}</div>{/if}
  <button class="pink big" disabled={$ui.starting || !players.length} onclick={() => game.startGame()}>
    {$ui.starting ? 'Picking photos…' : '🎉 Start the game'}
  </button>
</div>

<style>
  .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: .6rem; }
  .tile { background: var(--bg2); border: 1px solid var(--line); border-radius: 14px; padding: .7rem; display: flex; flex-direction: column; align-items: center; }
  .tile b { font-size: 1.6rem; }
  .tile span { color: var(--muted); font-size: .8rem; }
  .chart { display: flex; align-items: flex-end; gap: 3px; height: 110px; padding-bottom: 16px; }
  .colbar { flex: 1; min-width: 6px; height: 100%; position: relative; display: flex; align-items: flex-end; }
  .colbar i { width: 100%; background: linear-gradient(var(--pink), var(--yellow)); border-radius: 4px 4px 0 0; display: block; }
  .colbar small { position: absolute; top: 100%; left: 50%; transform: translateX(-50%); font-size: .6rem; color: var(--muted); }
  table { width: 100%; border-collapse: collapse; font-size: .9rem; }
  th, td { text-align: left; padding: .35rem .5rem; border-bottom: 1px solid var(--line); }
  th { color: var(--muted); font-weight: 600; font-size: .78rem; }
  fieldset { border: 1px solid var(--line); border-radius: 16px; padding: .8rem 1rem 1rem; margin: 0; }
  legend { padding: 0 .5rem; font-weight: 800; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: .9rem 1rem; }
  .field { display: flex; flex-direction: column; gap: .3rem; }
  .field.wide { grid-column: 1 / -1; }
  .field small { color: var(--muted); font-size: .75rem; line-height: 1.3; }
  .field.check { flex-direction: row; align-items: flex-start; gap: .6rem; color: var(--text); font-size: .95rem; }
  .field.check span { display: flex; flex-direction: column; gap: .2rem; }
  details summary { cursor: pointer; }
</style>
