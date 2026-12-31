<script lang="ts">
  import Icon from './Icon.svelte'
  import { onMount, untrack } from 'svelte'
  import { ClientGame } from '../lib/client'
  import { describeNetError } from '../lib/net'
  import { BUILD, versionFull } from '../lib/version'
  import { PhoneLibrary } from '../lib/phone'
  import type { Role } from '../lib/types'
  import { avatarFrom, imageEmbeddings } from '../lib/analyze'
  import { loadHuman } from '../lib/faces'
  import Controller from './Controller.svelte'
  import Uploader from './Uploader.svelte'

  let { code, fp = '', pw = '' }: { code: string; fp?: string; pw?: string } = $props()
  // svelte-ignore state_referenced_locally
  const game = new ClientGame(code, fp || undefined)
  const ui = game.ui
  const lib = new PhoneLibrary()

  const SELFIE_STEPS = ['Look straight at the camera', 'Smile or pull a face', 'Turn your head a little to the side']

  let name = $state(localStorage.getItem('snapster-name') ?? '')
  let role = $state<Role>('player')
  let password = $state(untrack(() => pw))
  // one entry per selfie: preview + embedding (null when no face model / no face found)
  let selfies = $state<({ url: string; emb: Float32Array | null; ok: boolean } | null)[]>([null, null, null])
  let avatar = $state<string | null>(null)
  let selfieBusy = $state(false)
  let selfieNote = $state('')
  let tab = $state<'photos' | 'game'>('photos')

  // after a while without a connection, explain the usual causes instead of spinning forever
  let slow = $state(false)
  $effect(() => {
    const waiting = $ui.stage === 'connecting' || ($ui.stage === 'joining' && !$ui.online)
    if (!waiting) return void (slow = false)
    const t = setTimeout(() => (slow = true), 15000)
    return () => clearTimeout(t)
  })

  let skipFaces = $state(false)
  const filled = $derived(selfies.filter((s) => s).length)
  const taken = $derived(selfies.filter((s) => s?.ok || (skipFaces && s)).length)
  const nextSlot = $derived(selfies.findIndex((s) => !(s?.ok || (skipFaces && s))))
  const embeddings = $derived(selfies.flatMap((s) => (s?.emb ? [s.emb] : [])))
  const hadFailure = $derived(selfies.some((s) => s && !s.ok))

  function sendFaces() {
    if (embeddings.length) game.send({ t: 'faces', embeddings: embeddings.map((f) => f.buffer.slice(0) as ArrayBuffer) })
  }

  onMount(() => {
    game.onWelcome = (m) => {
      lib.markHave(m.have)
      sendFaces()
      lib.resend(game)
    }
    game.onWant = (id) => lib.provide(game, id)
    game.onScan = (ids, faces) => void lib.scan(game, ids, faces)
    void lib.restore(code)
    game.start()
    // keep the phone awake while playing: a sleeping phone drops the connection
    let wake: { release(): Promise<void> } | null = null
    const grab = async () => {
      try {
        wake = await (navigator as any).wakeLock?.request('screen')
      } catch {
        /* not supported */
      }
    }
    grab()
    const vis = () => document.visibilityState === 'visible' && grab()
    document.addEventListener('visibilitychange', vis)
    return () => {
      document.removeEventListener('visibilitychange', vis)
      wake?.release().catch(() => {})
      game.destroy()
    }
  })

  // keep the phone-library counters in sync with host acknowledgements
  $effect(() => {
    lib.ack($ui.acked, $ui.refused, $ui.limit)
  })

  // anything the host has not confirmed is sent again: a message can get lost while the phone sleeps
  onMount(() => {
    const t = setInterval(() => {
      if ($ui.online && $ui.snap?.phase === 'lobby') lib.resend(game)
    }, 10000)
    return () => clearInterval(t)
  })

  async function onSelfie(e: Event, slot: number) {
    const file = (e.target as HTMLInputElement).files?.[0]
    ;(e.target as HTMLInputElement).value = ''
    if (!file) return
    selfieBusy = true
    selfieNote = 'Looking at your face…'
    try {
      const bmp = await createImageBitmap(file, { resizeWidth: 480, imageOrientation: 'from-image' })
      const preview = await avatarFrom(bmp, 160)
      if (slot === 0 || !avatar) avatar = await avatarFrom(bmp, 96)
      bmp.close()
      const h = await loadHuman((s) => (selfieNote = s))
      if (!h) {
        selfies[slot] = { url: preview, emb: null, ok: true }
        selfieNote = 'Face recognition is not available on this device, you can still play.'
      } else {
        const emb = await imageEmbeddings(file)
        if (emb[0]) {
          selfies[slot] = { url: preview, emb: emb[0], ok: true }
          selfieNote = ''
        } else {
          selfies[slot] = { url: preview, emb: null, ok: false }
          selfieNote = 'No face found in that one. Try again facing the light, a bit closer.'
        }
      }
    } catch {
      selfieNote = 'Could not read that photo, try again.'
    } finally {
      selfieBusy = false
    }
  }

  const canSwitch = $derived(!!$ui.snap && $ui.snap.phase === 'lobby')
  const switchTo = $derived<Role>($ui.me?.role === 'audience' ? 'player' : 'audience')
  function switchRole() {
    game.send({ t: 'role', role: switchTo })
  }

  function join(e: Event) {
    e.preventDefault()
    localStorage.setItem('snapster-name', name)
    game.join({ name: name.trim(), role, password })
  }

  /** last step for players: hand over the selfies and mark this phone as ready */
  function finishProfile(e: Event) {
    e.preventDefault()
    sendFaces()
    game.send({ t: 'profile', avatar })
  }
</script>

{#snippet roleSwitch()}
  {#if canSwitch && ($ui.me?.role === 'player' || $ui.snap?.settings.allowAudience)}
    <button type="button" class="ghost small" onclick={switchRole}>
      {switchTo === 'audience' ? 'Switch to just watching' : 'Switch to playing'}
    </button>
  {/if}
{/snippet}

<div class="narrow col" style="min-height:100dvh">
  {#if $ui.stage === 'connecting' || ($ui.stage === 'joining' && !$ui.online)}
    <div class="center col" style="margin:auto">
      <h2>{$ui.online ? 'Joining…' : `Looking for room ${code}…`}</h2>
      <p class="muted">If this takes long, check the code and that the host screen is open.</p>
      {#if $ui.error}
        <div class="err" style="text-align:left;font-size:.9rem">
          <b>{describeNetError($ui.error)}</b>
          <div class="muted">Error type: <code>{$ui.error}</code></div>
        </div>
      {/if}
      {#if slow}
        <div class="panel col" style="text-align:left;font-size:.9rem">
          <b>Still no connection?</b>
          <span>Check that the host screen is still open and shows this code.</span>
          <span>Guest or public Wi-Fi often blocks phones from reaching each other. Join the same Wi-Fi as the host, or switch to mobile data.</span>
          <button type="button" class="small" onclick={() => location.reload()}>Try again</button>
        </div>
      {/if}
      <a href="#/">Back</a>
    </div>
  {:else if $ui.stage === 'version'}
    <div class="center col" style="margin:auto">
      <h2>Different version</h2>
      <div>This phone: <b>{versionFull(BUILD)}</b></div>
      <div>Host screen: <b>{versionFull($ui.hostBuild)}</b></div>
      <p class="muted">Only the same version can play together. Refresh this page{$ui.hostBuild < BUILD ? ', and refresh the host screen too' : ''}.</p>
      <button onclick={() => location.reload()}>Refresh</button>
    </div>
  {:else if $ui.stage === 'denied' || $ui.stage === 'kicked'}
    <div class="center col" style="margin:auto">
      <h2>{$ui.stage === 'kicked' ? 'You were removed from the room' : 'Could not join'}</h2>
      <p class="err">{$ui.reason}</p>
      <button onclick={() => location.reload()}>Try again</button>
    </div>
  {:else if $ui.stage === 'pending'}
    <div class="center col" style="margin:auto">
      <h2>Waiting for the host to let you in…</h2>
    </div>
  {:else if $ui.stage === 'joining'}
    <form class="col" onsubmit={join}>
      <h1>Join room <span class="code">{code}</span></h1>
      <div class="panel col">
        <div>
          <label for="nm">Your name</label>
          <input id="nm" bind:value={name} maxlength="20" required placeholder="Name" autocomplete="nickname" />
        </div>
        <div class="row">
          <label class="row grow panel" style="padding:12px"><input type="radio" bind:group={role} value="player" /> Play</label>
          <label class="row grow panel" style="padding:12px"><input type="radio" bind:group={role} value="audience" /> Just watch</label>
        </div>
        <div>
          <label for="pw">Room password (shown on the host screen)</label>
          <input id="pw" bind:value={password} inputmode="numeric" autocomplete="off" />
        </div>
      </div>
      <button class="primary big" disabled={!name.trim()}>Join</button>
      {#if !$ui.online}<div class="err center">
          Connection lost, reconnecting…{#if $ui.error}
            ({describeNetError($ui.error)}){/if}
        </div>{/if}
    </form>
  {:else if $ui.stage === 'joined' && $ui.me && $ui.me.role === 'player' && $ui.snap && !$ui.snap.players.find((p) => p.id === $ui.me?.id)?.ready}
    <form class="col" onsubmit={finishProfile}>
      <h1>Set up your profile</h1>
      <div class="panel col">
        <b>Add up to 3 selfies <span class="muted" style="font-weight:400">(optional)</span></b>
        <div class="muted" style="font-size:.85rem">
          We use them to recognise you in photos, so you can get photos you’re in (or never get them). You can join with 0, 1, 2 or 3 selfies; three different
          ones make it much more reliable.
        </div>
        <div class="row" style="gap:.6rem;flex-wrap:nowrap">
          {#each selfies as s, i}
            <label class="selfie" class:ok={s?.ok} class:bad={s && !s.ok} class:next={i === nextSlot}>
              {#if s}<img src={s.url} alt="Selfie {i + 1}" />{:else}<Icon name="camera" size={24} />{/if}
              <small>{i + 1}</small>
              <input type="file" accept="image/*" capture="user" style="display:none" onchange={(e) => onSelfie(e, i)} disabled={selfieBusy} />
            </label>
          {/each}
        </div>
        {#if nextSlot >= 0}<div style="color:var(--accent)">
            {taken === 0 ? 'Optional: ' : ''}Selfie {nextSlot + 1}: {SELFIE_STEPS[nextSlot]}. Tap the highlighted frame.
          </div>{:else}<div style="color:var(--green)">All three done. Tap a frame to retake one.</div>{/if}
        {#if selfieNote}<div class="muted" style="font-size:.85rem">{selfieNote}</div>{/if}
        {#if hadFailure && !skipFaces && filled >= 1}
          <button type="button" class="ghost small" onclick={() => (skipFaces = true)}>Face not found? Continue without face recognition</button>
        {/if}
        <div class="muted" style="font-size:.78rem">
          Your face is analysed on this phone. Only a list of numbers (not the pictures) goes to the host screen, and it is forgotten when the game ends.
        </div>
      </div>
      <button class="primary big" disabled={selfieBusy}>{taken === 0 ? 'Ready, without selfies' : 'I’m ready'}</button>
      {@render roleSwitch()}
      {#if !$ui.online}<div class="err center">
          Connection lost, reconnecting…{#if $ui.error}
            ({describeNetError($ui.error)}){/if}
        </div>{/if}
    </form>
  {:else if $ui.stage === 'joined' && $ui.me}
    {@const snap = $ui.snap}
    {#if !$ui.online}<div class="tag bad center" style="align-self:center">
        Reconnecting…{#if $ui.error}
          {$ui.error}{/if}
      </div>{/if}
    {#if snap && snap.phase === 'lobby' && !snap.preparing}
      <div class="row center" style="justify-content:center;gap:.5rem">
        <button class="small" class:ghost={tab !== 'photos'} onclick={() => (tab = 'photos')}>My photos</button>
        <button class="small" class:ghost={tab !== 'game'} onclick={() => (tab = 'game')}>Lobby</button>
      </div>
      <div class="row" style="justify-content:center;gap:.5rem">
        {@render roleSwitch()}
        {#if $ui.me.role === 'player'}<button type="button" class="ghost small" onclick={() => game.send({ t: 'role', role: 'player' })}>
            Change my selfies
          </button>{/if}
      </div>
      <!-- stays in the page while hidden: a file input that is removed never reports what was picked -->
      <div class="col" style="display:{tab === 'photos' ? 'flex' : 'none'}">
        <Uploader {game} {lib} />
      </div>
      {#if tab === 'game'}<Controller {game} />{/if}
    {:else}
      <Controller {game} />
    {/if}
  {/if}
</div>

<style>
  .selfie {
    position: relative;
    flex: 1;
    aspect-ratio: 1;
    border-radius: 12px;
    border: 1px dashed var(--muted);
    display: grid;
    place-items: center;
    overflow: hidden;
    cursor: pointer;
    font-size: 2rem;
    background: var(--raised);
  }
  .selfie img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .selfie.ok {
    border: 2px solid var(--green);
  }
  .selfie.bad {
    border: 2px solid var(--red);
  }
  .selfie.next {
    border-color: var(--accent);
    box-shadow: none;
  }
  .selfie small {
    position: absolute;
    top: 8px;
    left: 8px;
    font-size: 0.8rem;
    font-weight: 500;
    color: var(--text);
    background: var(--bg);
    padding: 0 6px;
    border-radius: 4px;
  }
</style>
