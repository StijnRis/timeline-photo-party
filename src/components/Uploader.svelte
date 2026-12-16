<script lang="ts">
  import Icon from './Icon.svelte'
  import type { ClientGame } from '../lib/client'
  import type { PhoneLibrary } from '../lib/phone'

  let { game, lib }: { game: ClientGame; lib: PhoneLibrary } = $props()
  // svelte-ignore state_referenced_locally
  const st = lib.state
  // svelte-ignore state_referenced_locally
  const ui = game.ui
  const needGps = $derived($ui.snap?.settings.gameMode !== undefined && $ui.snap.settings.gameMode !== 'timeline')
  $effect(() => lib.setNeedGps(needGps, game))

  function pick(e: Event) {
    const files = Array.from((e.target as HTMLInputElement).files ?? [])
    ;(e.target as HTMLInputElement).value = ''
    if (files.length) lib.addFiles(files, game)
  }

  let now = $state(Date.now())
  $effect(() => {
    if (!$st.analysing) return
    const t = setInterval(() => (now = Date.now()), 1000)
    return () => clearInterval(t)
  })
  const secs = $derived((($st.endedAt || now) - $st.startedAt) / 1000)
  const acked = $derived($st.acked)

  let showAllUndated = $state(false)
  const undatedShown = $derived(showAllUndated ? $st.undated : $st.undated.slice(0, 5))

  const eta = $derived.by(() => {
    if (!$st.analysing || $st.done < 3) return ''
    const per = (Date.now() - $st.startedAt) / $st.done
    const sec = Math.round((per * ($st.total - $st.done)) / 1000)
    return sec > 90 ? `~${Math.round(sec / 60)} min left` : `~${sec}s left`
  })
</script>

<div class="col">
  <h2 style="margin:0">Add your own photos</h2>
  <div class="panel" style="border-color:var(--accent)">
    <b>The game is played with your photos.</b> Choose pictures from your own phone: the more you add, the better the game. Nobody else can add them for you.
  </div>
  <p class="muted" style="margin:0">
    Pick as many as you like, from your <b>camera roll</b> (photos saved from WhatsApp or Instagram have no date). Your phone checks the date, sharpness
    and faces and tells the host screen. The host then picks a varied set, and <b>only the photos that get played</b> are sent over, one at a time.
  </p>
  {#if needGps}
    <p class="muted" style="margin:0">
      This game uses a map: only photos with a <b>location</b> work. Turn on location tagging in your camera app; photos without one are left out.
      <b>Their location is sent to the host screen</b> as coordinates, and shown on the map after each round.
    </p>
  {/if}

  <details class="muted" style="font-size:.85rem">
    <summary>What leaves your phone?</summary>
    <ul style="margin:.4rem 0 0;padding-left:1.1rem">
      <li>Everything goes straight to the host screen, nothing is uploaded to a server.</li>
      <li>Sent up front: the photo's date, size, sharpness, face numbers (no face pictures) and a tiny preview.</li>
      <li>Sent only when a photo is played: a resized copy. Re-encoding removes the original EXIF data and GPS from the file.</li>
      <li>
        {needGps
          ? 'Map game: the location of each photo is also sent, as plain coordinates, because the guesses must be checked.'
          : 'The location of your photos is not sent. It would only be sent if the host switches to a map game.'}
      </li>
    </ul>
  </details>

  <label class="btn primary" style="cursor:pointer">
    <Icon name="image" />
    {$st.stored ? 'Add more photos' : 'Choose photos'}
    <input type="file" multiple accept="image/*" style="display:none" onchange={pick} disabled={$st.analysing} />
  </label>
  <label class="btn ghost" style="cursor:pointer">
    <Icon name="folder" /> Load a photo folder
    <input type="file" multiple webkitdirectory style="display:none" onchange={pick} disabled={$st.analysing} />
  </label>

  {#if $st.analysing || $st.done}
    <div class="bar"><i style="width:{$st.total ? ($st.done / $st.total) * 100 : 0}%"></i></div>
    <div class="muted center" style="font-size:.9rem">
      {$st.analysing ? 'Analysing' : 'Analysed'}
      {$st.done}/{$st.total}
      {eta}
      {#if $st.note}· {$st.note}{/if}
    </div>
    <div class="muted center" style="font-size:.8rem">
      {secs ? Math.round($st.done / secs) : 0} photos/s · reading a file takes {Math.round($st.readMs)} ms · {$st.sent} sent, {acked} confirmed by the host · {Math.round(
        secs,
      )} s
    </div>
    {#if $st.analysing}<button class="ghost small" onclick={() => lib.cancel()}>Stop (keeps what’s done)</button>{/if}
  {/if}

  {#if $st.stored || $st.undated.length}
    <div class="panel col" style="gap:.4rem">
      <div class="row" style="justify-content:space-between"><span>Shared with the host</span><b>{$st.acked} / {$st.stored}</b></div>
      {#if $st.refused}<div class="tag">
          The host keeps at most {$st.limit.toLocaleString()} photos per player: {$st.refused.toLocaleString()} were not shared (host_limit)
        </div>{/if}
      <div class="row" style="justify-content:space-between"><span class="muted">Fully analysed (picked photos only)</span><span>{$st.analysed}</span></div>
      {#if $st.skipped}<div class="row" style="justify-content:space-between">
          <span class="muted">Unreadable (skipped)</span><span>{$st.skipped}</span>
        </div>{/if}
      <div class="row" style="justify-content:space-between">
        <span class="muted">Face recognition</span><span>{$st.faces == null ? 'starts when the game is built' : $st.faces ? 'on' : 'not available'}</span>
      </div>
      {#if $st.served}<div class="row" style="justify-content:space-between"><span class="muted">Sent during the game</span><span>{$st.served}</span></div>{/if}
    </div>
  {/if}

  {#if $st.undated.length}
    <div class="panel col">
      <b>No date found in {$st.undated.length} photo{$st.undated.length === 1 ? '' : 's'}</b>
      <span class="muted" style="font-size:.85rem">Enter roughly when they were taken (month and year) or leave them out.</span>
      {#each undatedShown as it (it.id)}
        <div class="row" style="flex-wrap:nowrap">
          <img src={it.url} alt="" class="mini" />
          <input
            type="month"
            min="1995-01"
            max={new Date().toISOString().slice(0, 7)}
            onchange={(e) => lib.setManual(it.id, (e.target as HTMLInputElement).value, game)}
          />
          <button class="ghost small" onclick={() => lib.skipUndated(it.id)} aria-label="Leave out"><Icon name="x" /></button>
        </div>
      {/each}
      {#if $st.undated.length > 5}
        <button class="ghost small" onclick={() => (showAllUndated = !showAllUndated)}>
          {showAllUndated ? 'Show fewer' : `Show all ${$st.undated.length}`}
        </button>
      {/if}
    </div>
  {/if}

  <div class="panel" style="border-color:var(--accent)">
    <b>Keep this page open</b>
    <div class="muted" style="font-size:.85rem">
      The host asks your phone for a photo right when it is played. If the screen locks or you switch apps for long, the connection drops (it reconnects
      automatically when you come back). {$ui.online ? '' : 'Offline right now.'}
    </div>
  </div>
  <div class="muted" style="font-size:.78rem">
    Photos are shrunk and stripped of metadata on your phone and go straight to the host screen. No server stores them.
  </div>
</div>

<style>
  .mini {
    width: 56px;
    height: 56px;
    object-fit: cover;
    border-radius: 10px;
    flex: none;
  }
</style>
