<script lang="ts">
  import { get } from 'svelte/store'
  import type { ClientGame } from '../lib/client'
  import { analyzePicked, prepareUpload, type PhoneItem } from '../lib/phone'
  import { fmtDate } from '../lib/format'

  let { game, selfie }: { game: ClientGame; selfie: Float32Array[] } = $props()
  const ui = game.ui
  const K = $derived($ui.snap?.settings.photosPerPlayer ?? 10)

  let busy = $state(false)
  let progress = $state({ done: 0, total: 0 })
  let items = $state<PhoneItem[]>([])
  let undated = $state<PhoneItem[]>([])
  let skipped = $state(0)
  let noGps = $state(0)
  const needGps = $derived($ui.snap?.settings.gameMode !== undefined && $ui.snap.settings.gameMode !== 'timeline')
  let facesOn = $state<boolean | null>(null)
  let sending = $state(false)
  let sendNote = $state('')

  const chosen = $derived([...items, ...undated.filter((u) => u.manual != null)].filter((i) => i.selected))
  const sentCount = $derived(chosen.filter((c) => $ui.acked.includes(c.id)).length)
  const hostCount = $derived($ui.acked.length)

  async function pick(e: Event) {
    const files = Array.from((e.target as HTMLInputElement).files ?? [])
    ;(e.target as HTMLInputElement).value = ''
    if (!files.length) return
    busy = true
    progress = { done: 0, total: files.length }
    try {
      const r = await analyzePicked(files.slice(0, 400), {
        count: K,
        needGps,
        selfie,
        onProgress: (done, total) => (progress = { done, total }),
      })
      items = r.items
      undated = r.undated
      skipped = r.skipped
      noGps = r.noGps
      facesOn = r.faces
    } finally {
      busy = false
    }
  }

  function toggle(i: PhoneItem) {
    if (!i.selected && chosen.length >= K) return
    i.selected = !i.selected
  }

  function setManual(i: PhoneItem, v: string) {
    // <input type="month"> gives YYYY-MM
    const m = /^(\d{4})-(\d{2})$/.exec(v)
    if (!m) {
      i.manual = null
      i.selected = false
      return
    }
    i.manual = new Date(Number(m[1]), Number(m[2]) - 1, 15, 12).getTime()
    if (chosen.length < K) i.selected = true
  }

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

  async function waitFor(cond: () => boolean, ms: number) {
    const end = Date.now() + ms
    while (!cond() && Date.now() < end) await sleep(150)
    return cond()
  }

  async function send() {
    sending = true
    sendNote = ''
    try {
      for (const it of chosen) {
        if (get(game.ui).acked.includes(it.id)) continue
        const payload = await prepareUpload(it)
        // the location only travels along when the game actually uses the map
        if (!needGps) payload.gps = null
        for (let attempt = 0; attempt < 3; attempt++) {
          await waitFor(() => get(game.ui).online, 60000)
          game.send({ t: 'photo', ...payload })
          if (await waitFor(() => get(game.ui).acked.includes(it.id), 20000)) break
        }
      }
      game.send({ t: 'photos-done', count: chosen.length })
      sendNote = 'All sent! You can leave this page open while the others join.'
    } catch (e) {
      sendNote = 'Something went wrong while sending. Tap send to retry.'
    } finally {
      sending = false
    }
  }
</script>

<div class="col">
  <h2 style="margin:0">Your photos</h2>
  <p class="muted" style="margin:0">
    Pick up to a few dozen photos from your <b>camera roll</b> (not saved from WhatsApp or Instagram, those lose their date). We choose
    the {K} most varied ones for you, right here on your phone.
  </p>
  {#if needGps}
    <p class="muted" style="margin:0">
      📍 This game uses a map: only photos with a <b>location</b> work. Turn on location tagging in your camera app; photos without one are left out.
    </p>
  {/if}

  <label class="btn pink" style="cursor:pointer">
    🖼️ {items.length ? 'Pick different photos' : 'Choose photos'}
    <input type="file" multiple accept="image/*" style="display:none" onchange={pick} disabled={busy || sending} />
  </label>

  {#if busy}
    <div class="bar"><i style="width:{progress.total ? (progress.done / progress.total) * 100 : 0}%"></i></div>
    <div class="muted center">Analysing {progress.done}/{progress.total}… (dates, sharpness, faces)</div>
  {/if}

  {#if items.length || undated.length}
    <div class="muted" style="font-size:.85rem">
      {items.length} with a date · {undated.length} without{skipped ? ` · ${skipped} unreadable` : ''}
      {noGps ? ` · ${noGps} left out (no location)` : ''}
      · {facesOn ? 'face recognition on' : 'face recognition unavailable'} · tap to include / exclude
    </div>
    <div class="grid">
      {#each items as it (it.id)}
        <button class="thumb" class:on={it.selected} onclick={() => toggle(it)} aria-pressed={it.selected} aria-label="Toggle photo from {fmtDate(it.a.date as number)}">
          <img src={it.url} alt="" loading="lazy" />
          {#if it.selected}<span class="chk">✓</span>{/if}
          {#if $ui.acked.includes(it.id)}<span class="sent">sent</span>{/if}
        </button>
      {/each}
    </div>
    {#if undated.length}
      <div class="panel col">
        <b>No date found in these photos</b>
        <span class="muted" style="font-size:.85rem">Enter roughly when they were taken (month and year), or leave them out.</span>
        {#each undated as it (it.id)}
          <div class="row" style="flex-wrap:nowrap">
            <img src={it.url} alt="" class="mini" />
            <input type="month" min="1995-01" max={new Date().toISOString().slice(0, 7)} onchange={(e) => setManual(it, (e.target as HTMLInputElement).value)} />
          </div>
        {/each}
      </div>
    {/if}
    <button class="green big" disabled={!chosen.length || sending || chosen.length === sentCount} onclick={send}>
      {sending ? `Sending ${sentCount + 1}/${chosen.length}…` : `Send ${chosen.length - sentCount} photo${chosen.length - sentCount === 1 ? '' : 's'}`}
    </button>
  {/if}
  {#if sendNote}<div class="center" style="color:var(--green)">{sendNote}</div>{/if}
  <div class="muted center" style="font-size:.85rem">{hostCount} photo{hostCount === 1 ? '' : 's'} received by the host screen</div>
  <div class="muted" style="font-size:.78rem">
    Photos are shrunk and stripped of metadata on your phone (in map games only the coordinates are sent along, to check guesses), then sent straight to the host screen. No server stores them, and they disappear when the host closes the tab.
  </div>
</div>

<style>
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
  .thumb { position: relative; padding: 0; aspect-ratio: 1; border-radius: 12px; overflow: hidden; border: 3px solid transparent; background: var(--bg2); }
  .thumb:not(.on) img { opacity: .45; }
  .thumb.on { border-color: var(--green); }
  .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .chk { position: absolute; top: 4px; right: 4px; background: var(--green); color: #14102b; border-radius: 50%; width: 22px; height: 22px; display: grid; place-items: center; font-size: .8rem; }
  .sent { position: absolute; bottom: 4px; left: 4px; background: #000a; font-size: .65rem; border-radius: 6px; padding: 1px 5px; }
  .mini { width: 56px; height: 56px; object-fit: cover; border-radius: 10px; flex: none; }
</style>
