<script lang="ts">
  import { onMount } from 'svelte'
  import { ClientGame } from '../lib/client'
  import type { Role } from '../lib/types'
  import { avatarFrom, imageEmbeddings } from '../lib/analyze'
  import { loadHuman } from '../lib/faces'
  import Controller from './Controller.svelte'
  import Uploader from './Uploader.svelte'

  let { code, fp = '' }: { code: string; fp?: string } = $props()
  const game = new ClientGame(code, fp || undefined)
  const ui = game.ui

  let name = $state(localStorage.getItem('tpp-name') ?? '')
  let role = $state<Role>('player')
  let password = $state('')
  let avatar = $state<string | null>(null)
  let selfie = $state<Float32Array[]>([])
  let selfieBusy = $state(false)
  let selfieNote = $state('')
  let tab = $state<'photos' | 'game'>('photos')

  onMount(() => {
    game.onWelcome = () => {
      if (selfie.length) game.send({ t: 'faces', embeddings: selfie.map((f) => f.buffer.slice(0) as ArrayBuffer) })
    }
    game.start()
    return () => game.destroy()
  })

  async function onSelfie(e: Event) {
    const file = (e.target as HTMLInputElement).files?.[0]
    if (!file) return
    selfieBusy = true
    selfieNote = 'Looking at your face…'
    try {
      const bmp = await createImageBitmap(file, { resizeWidth: 480 })
      avatar = await avatarFrom(bmp)
      bmp.close()
      const h = await loadHuman((s) => (selfieNote = s))
      if (!h) {
        selfieNote = 'Face recognition is not available on this device. You can still play.'
      } else {
        const emb = await imageEmbeddings(file)
        if (emb[0]) {
          selfie = [...selfie, emb[0]].slice(-3)
          selfieNote = `✓ Got it (${selfie.length}/3). A second selfie makes matching more reliable.`
        } else selfieNote = 'No face found. Try again with good light, facing the camera.'
      }
    } catch (err) {
      selfieNote = 'Could not read that photo.'
    } finally {
      selfieBusy = false
      ;(e.target as HTMLInputElement).value = ''
    }
  }

  function join(e: Event) {
    e.preventDefault()
    localStorage.setItem('tpp-name', name)
    game.join({ name: name.trim(), role, password, avatar })
    if (selfie.length) game.send({ t: 'faces', embeddings: selfie.map((f) => f.buffer.slice(0) as ArrayBuffer) })
  }
</script>

<div class="narrow col" style="min-height:100dvh">
  {#if $ui.stage === 'connecting' || ($ui.stage === 'joining' && !$ui.online)}
    <div class="center col" style="margin:auto">
      <div style="font-size:3rem">📡</div>
      <h2>{$ui.online ? 'Joining…' : `Looking for room ${code}…`}</h2>
      <p class="muted">If this takes long, check the code and that the host screen is open.</p>
      <a href="#/">Back</a>
    </div>
  {:else if $ui.stage === 'denied' || $ui.stage === 'kicked'}
    <div class="center col" style="margin:auto">
      <div style="font-size:3rem">🚫</div>
      <h2>{$ui.stage === 'kicked' ? 'You were removed from the room' : 'Could not join'}</h2>
      <p class="err">{$ui.reason}</p>
      <button onclick={() => location.reload()}>Try again</button>
    </div>
  {:else if $ui.stage === 'pending'}
    <div class="center col" style="margin:auto">
      <div style="font-size:3rem">⏳</div>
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
          <label class="row grow panel" style="padding:.7rem"><input type="radio" bind:group={role} value="player" /> 🎮 Play</label>
          <label class="row grow panel" style="padding:.7rem"><input type="radio" bind:group={role} value="audience" /> 👀 Just watch</label>
        </div>
        {#if role === 'player'}
          <div class="col">
            <label for="selfie">Take a selfie. It is used to recognise you in photos so you can get photos you’re in (or never get them).</label>
            <div class="row">
              {#if avatar}<img class="avatar lg" src={avatar} alt="Your selfie" />{/if}
              <label class="btn pink" style="cursor:pointer">
                {avatar ? '📷 Retake / add another' : '🤳 Take selfie'}
                <input id="selfie" type="file" accept="image/*" capture="user" style="display:none" onchange={onSelfie} disabled={selfieBusy} />
              </label>
            </div>
            {#if selfieNote}<div class="muted" style="font-size:.85rem">{selfieNote}</div>{/if}
            <div class="muted" style="font-size:.78rem">
              Your face is analysed on this phone. Only a list of numbers (not the picture) goes to the host screen, and it is forgotten when the game ends.
            </div>
          </div>
        {/if}
        <div>
          <label for="pw">Room password (only if the host set one)</label>
          <input id="pw" bind:value={password} placeholder="optional" autocomplete="off" />
        </div>
      </div>
      <button class="pink big" disabled={!name.trim() || selfieBusy}>Join</button>
      {#if !$ui.online}<div class="err center">Connection lost, reconnecting…</div>{/if}
    </form>
  {:else if $ui.stage === 'joined' && $ui.me}
    {@const snap = $ui.snap}
    {#if !$ui.online}<div class="tag bad center" style="align-self:center">Reconnecting…</div>{/if}
    {#if snap && snap.phase === 'lobby' && $ui.me.role === 'player'}
      <div class="row center" style="justify-content:center;gap:.5rem">
        <button class="small" class:ghost={tab !== 'photos'} onclick={() => (tab = 'photos')}>My photos</button>
        <button class="small" class:ghost={tab !== 'game'} onclick={() => (tab = 'game')}>Lobby</button>
      </div>
      {#if tab === 'photos'}
        <Uploader {game} {selfie} />
      {:else}
        <Controller {game} />
      {/if}
    {:else}
      <Controller {game} />
    {/if}
  {/if}
</div>
