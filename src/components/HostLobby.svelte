<script lang="ts">
  import Icon from './Icon.svelte'
  import { describeNetError, joinLink } from '../lib/net'
  import type { HostGame, HostUpload } from '../lib/host'
  import { onMount } from 'svelte'
  import { fmtSecs, secsLeft } from '../lib/format'
  import { fmtSpan } from '../lib/stats'
  import { modeRules } from '../lib/modes'
  import Qr from './Qr.svelte'
  import SettingsForm from './SettingsForm.svelte'

  let { game }: { game: HostGame } = $props()
  // svelte-ignore state_referenced_locally
  const ui = game.ui
  const problems = $derived($ui.log.filter((l) => l.level !== 'info').length)
  const joinUrl = $derived(joinLink(game.code, $ui.fp ?? undefined, $ui.snap.settings.password))
  let copied = $state(false)
  const players = $derived($ui.snap.players.filter((p) => p.role === 'player' && !p.pending))
  /** why the Start button is disabled, or '' when the game can start */
  const startBlocked = $derived(
    $ui.starting
      ? 'The game is already starting.'
      : !players.length
        ? 'Nobody has joined yet: at least one player is needed.'
        : players.some((p) => !p.ready)
          ? 'Waiting for everybody to be ready. Remove anyone who is stuck with the cross.'
          : '',
  )
  const audience = $derived($ui.snap.players.filter((p) => p.role === 'audience' && !p.pending))
  const pending = $derived($ui.snap.players.filter((p) => p.pending))
  const ix = $derived($ui.index)
  const st = $derived($ui.stats)
  const needs = $derived(modeRules($ui.snap.settings.gameMode).needs)
  const usable = $derived(needs === 'date' ? st.dated : st.withLocation)
  const warm = $derived($ui.warm)
  const maxYear = $derived(Math.max(1, ...st.byPeriod.map((y) => y.count)))
  const nameOf = (id: string) => (id === 'library' ? 'Folder' : ($ui.snap.players.find((p) => p.id === id)?.name ?? '?'))
  const sources = $derived(Object.entries(st.bySource).sort((a, b) => b[1].count - a[1].count))
  const prep = $derived($ui.prep)
  let now = $state(Date.now())
  onMount(() => {
    const t = setInterval(() => (now = Date.now()), 1000)
    return () => clearInterval(t)
  })
  /** who is doing the work: each phone and this screen, with their own speed */
  const prepWorkers = $derived(
    prep
      ? Object.entries(prep.workers).map(([id, w]) => {
          const sec = Math.max(1, (now - prep.startedAt) / 1000)
          const rate = w.done / sec
          return {
            id,
            name: id === 'library' ? 'Folder (this screen)' : nameOf(id),
            ...w,
            rate,
            left: w.done >= 3 && rate > 0 ? (w.total - w.done) / rate : null,
            working: w.done < w.total,
          }
        })
      : [],
  )
  const prepRate = $derived(prep && prep.done ? prep.done / Math.max(1, (now - prep.startedAt) / 1000) : 0)
  const prepEta = $derived.by(() => {
    if (!prep || prep.done < 3) return ''
    const sec = Math.round((((Date.now() - prep.startedAt) / prep.done) * (prep.total - prep.done)) / 1000)
    return sec > 60 ? `~${Math.round(sec / 60)} min left` : `~${sec}s left`
  })
  /** phones that are still scanning their photos, with what is left */
  const uploading = $derived(
    players
      .concat(audience)
      .flatMap((p) =>
        $ui.uploads[p.id]?.running
          ? [{ p, u: $ui.uploads[p.id], left: secsLeft($ui.uploads[p.id].done, $ui.uploads[p.id].total, $ui.uploads[p.id].elapsedMs) }]
          : [],
      ),
  )
  const upTotal = $derived({
    done: uploading.reduce((n, x) => n + x.u.done, 0),
    total: uploading.reduce((n, x) => n + x.u.total, 0),
    left: Math.max(0, ...uploading.map((x) => x.left ?? 0)),
  })
  /** one plain sentence about where the time goes, from the numbers both sides measured */
  function diagnosis(u: HostUpload): string {
    const inFlight = u.sent - u.received
    if (inFlight > 500) return `${inFlight} photos are sent but not yet received: the connection or this screen is the slow part`
    return 'The phone is the slow part: reading the photo files'
  }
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
  const eta = $derived.by(() => {
    if (!ix.running || ix.done < 5) return ''
    const per = (Date.now() - ix.startedAt) / ix.done
    const sec = Math.round((per * (ix.total - ix.done)) / 1000)
    return sec > 60 ? `~${Math.round(sec / 60)} min left` : `~${sec}s left`
  })
</script>

<div class="wrap col">
  <div class="row" style="justify-content:space-between">
    <h1 class="brand" style="margin:0"><Icon name="camera" size={28} /> Snapster</h1>
    <div class="row">
      <span class="tag" class:ok={$ui.net === 'ready'} class:bad={$ui.net === 'error'}>
        {$ui.net === 'ready'
          ? 'Room open'
          : $ui.net === 'error'
            ? `Connection problem: ${describeNetError($ui.netDetail)} (${$ui.netDetail})`
            : 'Opening room…'}
      </span>
    </div>
  </div>

  <div class="panel row" style="gap:1.5rem">
    <Qr text={joinUrl} size={200} />
    <div class="col grow">
      <div class="muted">Scan the code, or go to this page and enter the room code (scanning also verifies this screen)</div>
      <div class="code" style="font-size:3.2rem">{game.code}</div>
      {#if $ui.snap.settings.password}<div class="muted">Password: <b class="code">{$ui.snap.settings.password}</b></div>{/if}
      <div class="row">
        <button class="ghost small" onclick={copy}>{copied ? 'Copied' : 'Copy join link'}</button>
        <span class="muted" style="font-size:.8rem;word-break:break-all">{joinUrl}</span>
      </div>
    </div>
  </div>

  {#if pending.length}
    <div class="panel col" style="border-color:var(--accent)">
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
        <span class="tag" class:ok={p.ready}>{p.ready ? 'ready' : 'setting up profile…'}</span>
        <span class="tag">{p.photosReady} photos</span>
        <button class="ghost small" onclick={() => game.kick(p.id)} aria-label="Remove {p.name}"><Icon name="x" /></button>
      </div>
    {:else}
      <div class="muted">Waiting for players to join…</div>
    {/each}
    {#if audience.length}<div class="muted">{audience.length} spectator(s): {audience.map((a) => a.name).join(', ')}</div>{/if}
  </div>

  {#if uploading.length}
    <div class="panel col">
      <div class="row" style="justify-content:space-between">
        <h3 style="margin:0">Still uploading ({uploading.length})</h3>
        <b>{upTotal.done} / {upTotal.total} photos · {upTotal.left ? `~${fmtSecs(upTotal.left)} left` : 'estimating…'}</b>
      </div>
      {#each uploading as { p, u, left } (p.id)}
        <div class="col" style="gap:.25rem">
          <div class="row" style="justify-content:space-between">
            <span>
              <b>{p.name}</b>
              {#if !p.connected}<span class="tag bad">offline: scan paused</span>{/if}
            </span>
            <span>{u.done} / {u.total} · {left == null ? 'estimating…' : `~${fmtSecs(left)} left`}</span>
          </div>
          <div class="bar"><i style="width:{u.total ? (u.done / u.total) * 100 : 0}%"></i></div>
          <div class="muted" style="font-size:.8rem">
            {u.elapsedMs ? Math.round((u.done / u.elapsedMs) * 1000) : 0} photos/s · reading a file takes {Math.round(u.readMs)} ms · this screen handles a batch
            in
            {Math.round(u.hostMs)} ms · {u.sent - u.received} sent but not received yet. {diagnosis(u)}.
          </div>
        </div>
      {/each}
    </div>
  {/if}

  <div class="panel col">
    <div class="row" style="justify-content:space-between">
      <h3 style="margin:0">Photos</h3>
      <div class="row">
        <label class="btn small" style="cursor:pointer">
          <Icon name="folder" /> Load a photo folder
          <input type="file" multiple webkitdirectory style="display:none" onchange={pickFolder} />
        </label>
        <label class="btn small ghost" style="cursor:pointer">
          <Icon name="image" /> Pick photos
          <input type="file" multiple accept="image/*" style="display:none" onchange={pickFolder} />
        </label>
        {#if ix.running}<button class="ghost small" onclick={() => game.cancelIndex()}>Stop</button>{/if}
      </div>
    </div>

    {#if ix.total}
      <div class="bar"><i style="width:{(ix.done / ix.total) * 100}%"></i></div>
      <div class="muted" style="font-size:.85rem">{ix.running ? 'Scanning folder' : 'Folder scanned'} {ix.done}/{ix.total} {eta}</div>
    {/if}

    <div class="tiles">
      <div class="tile"><b>{st.total}</b><span>photos shared</span></div>
      <div class="tile" class:on={needs === 'date'}><b>{st.dated}</b><span>with a date</span></div>
      <div class="tile" class:on={needs === 'location'}><b>{st.withLocation}</b><span>with a location</span></div>
    </div>
    {#if st.total}
      <div class="muted" style="font-size:.85rem">
        This game mode needs a {needs}: {usable} of {st.total} photos can be played.
      </div>
      <table>
        <thead><tr><th>From</th><th>Photos</th><th>With date</th><th>With location</th></tr></thead>
        <tbody>
          {#each sources as [id, v]}
            <tr>
              <td>{nameOf(id)}</td>
              <td>{v.count}</td>
              <td>{v.dated}</td>
              <td>{v.located}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {:else}
      <div class="muted">No photos yet. Players add them on their phones.</div>
    {/if}

    {#if st.byPeriod.length}
      <details>
        <summary>When they were taken, and who is in them</summary>
        <div class="col" style="margin-top:.6rem">
          <div class="muted" style="font-size:.85rem">
            Photos per {st.periodUnit}{st.minDate != null && st.maxDate != null ? `, ${fmtSpan(st.minDate, st.maxDate)}` : ''}
          </div>
          <div class="chart" role="img" aria-label="Photos per {st.periodUnit}">
            {#each st.byPeriod as y}
              <div class="colbar" title="{y.label}: {y.count}">
                <i style="height:{Math.max(y.count ? 4 : 0, (y.count / maxYear) * 100)}%"></i>
                <small>{st.byPeriod.length > 14 && st.periodUnit === 'year' ? y.short.slice(2) : y.short}</small>
              </div>
            {/each}
          </div>
          {#if players.length}
            <div class="muted" style="font-size:.85rem">Times each contestant was found in the photos looked at so far</div>
            <div class="found">
              {#each players as p}<span class="tag">{p.name}: {st.appearances[p.id] ?? 0}×</span>{/each}
            </div>
          {/if}
        </div>
      </details>
    {/if}
  </div>

  <details class="panel">
    <summary>Game settings: first to {$ui.snap.settings.cardsToWin} cards, {$ui.snap.settings.turnSeconds}s per turn</summary>
    <div style="margin-top:12px"><SettingsForm {game} /></div>
  </details>

  {#if $ui.log.length}
    <details class="panel" open={problems > 0}>
      <summary>Event log ({$ui.log.length}){problems ? ` (${problems} problems)` : ''}</summary>
      {#each [...$ui.log].reverse().slice(0, 30) as l}
        <div style="font-size:.85rem;color:{l.level === 'error' ? 'var(--red)' : l.level === 'warn' ? 'var(--accent)' : 'var(--muted)'}">
          {hhmm(l.at)}
          {l.msg}
        </div>
      {/each}
    </details>
  {/if}

  {#if $ui.error}<div class="err">{$ui.error}</div>{/if}
  {#if warm.total && !$ui.snap.settings.famous}
    <div class="col" style="gap:.3rem">
      {#if warm.done < warm.total}
        <div class="bar"><i style="width:{(warm.done / warm.total) * 100}%"></i></div>
        <div class="muted center" style="font-size:.85rem">
          Getting photos ready for the game: {warm.done}/{warm.total}. Starting now would wait for the rest.
        </div>
      {:else}
        <div class="center" style="font-size:.85rem;color:var(--green)">{warm.total} photos are ready, the game can start right away.</div>
      {/if}
    </div>
  {/if}
  {#if warm.repeats && !$ui.snap.settings.famous}
    <div class="center" style="font-size:.85rem;color:var(--accent)">
      Too few unseen photos left, so {warm.repeats} from an earlier round can come up again. Add more photos to avoid that.
    </div>
  {/if}
  <!-- hovering (or tapping) the wrapper shows why: disabled buttons do not fire pointer events themselves -->
  <div class="startwrap col">
    <button class="primary big" disabled={!!startBlocked} onclick={() => game.startGame()}>
      <Icon name="play" />
      {$ui.starting ? 'Picking photos…' : 'Start the game'}
    </button>
    {#if startBlocked && !$ui.starting}<span class="why" role="tooltip">{startBlocked}</span>{/if}
  </div>
</div>

{#if prep}
  <div class="prep col center">
    <h1>Finishing the last photos…</h1>
    <div class="slide">
      {#if $ui.slide}<img src={$ui.slide} alt="" />{:else}<Icon name="camera" size={48} />{/if}
    </div>
    <div class="bar" style="width:min(90vw,520px)"><i style="width:{(prep.done / Math.max(1, prep.total)) * 100}%"></i></div>
    <div class="muted">Looking through {prep.done}/{prep.total} photos still to do {prepEta}</div>
    {#if prepWorkers.length}
      <div class="col workers">
        <div class="muted">{prepRate.toFixed(1)} photos/s in total</div>
        {#each prepWorkers as w (w.id)}
          <div class="col" style="gap:.2rem">
            <div class="row" style="justify-content:space-between">
              <span>
                <b>{w.name}</b>
                {#if w.working}<span class="tag ok">working</span>{:else}<span class="tag">done</span>{/if}
              </span>
              <span>
                {w.done}/{w.total} · {w.rate.toFixed(1)} photos/s · {w.working ? (w.left == null ? 'estimating…' : `~${fmtSecs(w.left)} left`) : 'finished'}
              </span>
            </div>
            <div class="bar"><i style="width:{(w.done / Math.max(1, w.total)) * 100}%"></i></div>
          </div>
        {/each}
      </div>
    {/if}
    {#if players.length}
      <div class="col workers">
        <div class="muted">Face matching: times each contestant was found so far{$ui.facesReady ? '' : ' (face model still loading)'}</div>
        <div class="found">
          {#each players as p (p.id)}
            <span class="tag" class:ok={(st.appearances[p.id] ?? 0) > 0}>{p.name}: {st.appearances[p.id] ?? 0}×</span>
          {/each}
        </div>
      </div>
    {/if}
    <button class="primary big" onclick={() => game.startGame()}><Icon name="play" /> Start now with the photos that are ready</button>
  </div>
{/if}

<style>
  .startwrap {
    position: relative;
    gap: 0;
  }
  .why {
    position: absolute;
    bottom: calc(100% + 8px);
    left: 50%;
    transform: translateX(-50%);
    width: max-content;
    max-width: min(92vw, 360px);
    padding: 8px 12px;
    border-radius: 10px;
    background: var(--raised);
    border: 1px solid var(--accent);
    color: var(--text);
    font-size: 0.875rem;
    text-align: center;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.15s var(--ease);
  }
  .startwrap:hover .why,
  .startwrap:focus-within .why,
  .startwrap:active .why {
    opacity: 1;
  }
  @media (hover: none) {
    .why {
      position: static;
      transform: none;
      width: auto;
      max-width: none;
      opacity: 1;
      border: none;
      background: none;
      color: var(--muted);
      padding: 6px 0 0;
    }
  }
  .prep {
    position: fixed;
    inset: 0;
    z-index: 20;
    background: var(--bg);
    justify-content: center;
    align-items: center;
    gap: 16px;
    padding: 16px;
    text-align: center;
  }
  .workers {
    width: min(90vw, 520px);
    gap: 0.6rem;
    font-size: 0.85rem;
    text-align: left;
  }
  .found {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
  .slide {
    width: min(90vw, 520px);
    height: min(50vh, 400px);
    display: grid;
    place-items: center;
  }
  .slide img {
    max-width: 100%;
    max-height: 100%;
    border-radius: 16px;
    animation: pop 0.4s var(--ease);
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
    gap: 0.6rem;
  }
  .tile.on {
    border-color: var(--accent);
  }
  .tile {
    background: var(--raised);
    border: 1px solid var(--line);
    border-radius: 12px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .tile b {
    font-family: var(--mono);
    font-size: 1.5rem;
    font-weight: 500;
    text-align: center;
  }
  .tile span {
    color: var(--muted);
    font-size: 0.8rem;
  }
  .chart {
    display: flex;
    align-items: flex-end;
    gap: 3px;
    height: 110px;
    padding-bottom: 16px;
  }
  .colbar {
    flex: 1;
    min-width: 6px;
    height: 100%;
    position: relative;
    display: flex;
    align-items: flex-end;
  }
  .colbar i {
    width: 100%;
    background: var(--accent);
    border-radius: 4px 4px 0 0;
    display: block;
  }
  .colbar small {
    position: absolute;
    top: 100%;
    left: 50%;
    transform: translateX(-50%);
    font-family: var(--mono);
    font-size: 0.75rem;
    color: var(--muted);
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.9rem;
  }
  th,
  td {
    text-align: left;
    padding: 0.35rem 0.5rem;
    border-bottom: 1px solid var(--line);
  }
  th {
    color: var(--muted);
    font-weight: 500;
    font-size: 0.8125rem;
  }
  details summary {
    cursor: pointer;
  }
</style>
