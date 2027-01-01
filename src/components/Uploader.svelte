<script lang="ts">
  import Icon from './Icon.svelte'
  import type { ClientGame } from '../lib/client'
  import type { PhoneLibrary } from '../lib/phone'

  let { game, lib }: { game: ClientGame; lib: PhoneLibrary } = $props()
  // svelte-ignore state_referenced_locally
  const st = lib.state
  // svelte-ignore state_referenced_locally
  const ui = game.ui
  const ua = navigator.userAgent
  const android = /Android/i.test(ua)
  const ios = /iPhone|iPad|iPod/i.test(ua)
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
  <h2 style="margin:0">Add your photos</h2>
  <p style="margin:0">The game is played with <b>your</b> photos, and nobody can add them for you. Pick as many as you like: the more, the better.</p>

  <label class="btn primary big" style="cursor:pointer">
    <Icon name="image" />
    {$st.stored ? 'Add more photos' : 'Choose photos'}
    <input type="file" multiple accept="image/*" style="display:none" onchange={pick} disabled={$st.analysing} />
  </label>
  <p class="muted" style="margin:0;font-size:.85rem">
    {#if ios}
      After selecting, tap <b>Add</b> or the ✓ at the top right. If your iPhone gets stuck on hundreds of photos, add them in a few smaller rounds.
    {:else if !android}
      Photos from your camera roll work best: copies saved from WhatsApp or Instagram have no date or location.
    {/if}
  </p>
  {#if android}
    <div class="panel col" style="gap:.4rem;font-size:.9rem">
      <span>
        <b>Android hides where your photos were taken</b> from websites, in every browser. Photos picked here work in the timeline game, but cannot be used in map
        games.
      </span>
      <span class="muted">
        For map games, add a zip file instead: in the <b>Files by Google</b> app select the photos, tap <b>⋮ → Compress</b>, then choose that zip here. Zip a few
        hundred at a time.
      </span>
      <label class="btn ghost small" style="cursor:pointer">
        Add a zip file
        <input type="file" multiple accept=".zip" style="display:none" onchange={pick} disabled={$st.analysing} />
      </label>
    </div>
  {/if}

  {#if $st.analysing || $st.done || $st.note}
    <div class="bar"><i style="width:{$st.total ? ($st.done / $st.total) * 100 : 0}%"></i></div>
    <div class="muted center" style="font-size:.9rem">
      {$st.analysing ? 'Reading' : 'Read'}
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

  {#if $st.stored}
    <div class="panel col" style="gap:.4rem">
      <div class="row between"><span>Shared with the host</span><b>{$st.acked} / {$st.stored}</b></div>
      <div class="row between"><span class="muted">With a date (timeline game)</span><span>{$st.dated}</span></div>
      <div class="row between"><span class="muted">With a location (map games)</span><span>{$st.located}</span></div>
      {#if !$ui.online}<div class="err">Offline: the rest is sent when the connection is back.</div>{/if}
      {#if !$st.located}<div style="color:var(--accent);font-size:.85rem">
          None of your photos has a location, so they cannot be played in a map game.
          {android ? 'Add them as a zip file as described above, and' : 'To fix that,'} turn on location tags in your camera app.
        </div>{/if}
      {#if $st.refused}<div class="tag">
          The host keeps at most {$st.limit.toLocaleString()} photos per player: {$st.refused.toLocaleString()} were not shared (host_limit)
        </div>{/if}
      {#if $st.analysed}<div class="row between"><span class="muted">Prepared for the game</span><span>{$st.analysed}</span></div>{/if}
      {#if $st.skipped}<div class="row between"><span class="muted">Unreadable (skipped)</span><span>{$st.skipped}</span></div>{/if}
      {#if $st.faces === false}<div class="row between"><span class="muted">Face recognition</span><span>not available</span></div>{/if}
      {#if $st.served}<div class="row between"><span class="muted">Sent during the game</span><span>{$st.served}</span></div>{/if}
    </div>
  {/if}

  {#if $st.undated.length}
    <details class="panel">
      <summary>{$st.undated.length} without a date: add one (optional)</summary>
      <div class="col" style="margin-top:.6rem">
        <span class="muted" style="font-size:.85rem">Only the timeline game needs a date. Enter roughly the month they were taken.</span>
        {#each undatedShown as it (it.id)}
          <div class="row" style="flex-wrap:nowrap">
            <img src={it.url} alt="" class="mini" />
            <input
              type="month"
              min="1995-01"
              max={new Date().toISOString().slice(0, 7)}
              onchange={(e) => lib.setManual(it.id, (e.target as HTMLInputElement).value, game)}
            />
          </div>
        {/each}
        {#if $st.undated.length > 5}
          <button class="ghost small" onclick={() => (showAllUndated = !showAllUndated)}>
            {showAllUndated ? 'Show fewer' : `Show all ${$st.undated.length}`}
          </button>
        {/if}
      </div>
    </details>
  {/if}

  <p style="margin:0;font-size:.9rem">
    <b>Keep this page open.</b>
    <span class="muted">Your phone hands over a photo right when it is played.</span>
  </p>

  <details class="muted" style="font-size:.85rem">
    <summary>What leaves your phone?</summary>
    <ul style="margin:.4rem 0 0;padding-left:1.1rem">
      <li>Everything goes straight to the host screen, nothing is uploaded to a server.</li>
      <li>Sent right away: each photo’s date and location (as plain coordinates).</li>
      <li>To name the town of a photo in the game, the host screen asks OpenStreetMap with those coordinates (never the photo).</li>
      <li>Sent for photos that may be picked: size, sharpness, face numbers (no face pictures) and a tiny preview.</li>
      <li>Sent only when a photo is played: a resized copy, without the original EXIF data.</li>
    </ul>
  </details>
</div>

<style>
  .between {
    justify-content: space-between;
  }
  .mini {
    width: 56px;
    height: 56px;
    object-fit: cover;
    border-radius: 10px;
    flex: none;
  }
</style>
