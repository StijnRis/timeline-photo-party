<script lang="ts">
  import Icon from './Icon.svelte'
  import { onMount, untrack } from 'svelte'
  import { ClientGame } from '../lib/client'
  import { describeNetError } from '../lib/net'
  import { BUILD, versionFull } from '../lib/version'
  import { PhoneLibrary } from '../lib/phone'
  import type { Role } from '../lib/types'
  import { Selfies, usable } from '../lib/selfies'
  import Profile from './Profile.svelte'
  import Controller from './Controller.svelte'
  import Uploader from './Uploader.svelte'

  let { code, fp = '', pw = '' }: { code: string; fp?: string; pw?: string } = $props()
  // svelte-ignore state_referenced_locally
  const game = new ClientGame(code, fp || undefined)
  const ui = game.ui
  const lib = new PhoneLibrary()

  let name = $state(localStorage.getItem('snapster-name') ?? '')
  let role = $state<Role>('player')
  let password = $state(untrack(() => pw))
  let tab = $state<'photos' | 'game'>('photos')

  // after a while without a connection, explain the usual causes instead of spinning forever
  let slow = $state(false)
  $effect(() => {
    const waiting = $ui.stage === 'connecting' || ($ui.stage === 'joining' && !$ui.online)
    if (!waiting) return void (slow = false)
    const t = setTimeout(() => (slow = true), 15000)
    return () => clearTimeout(t)
  })

  const selfies = new Selfies(untrack(() => code))
  const mySelfies = selfies.list

  function sendFaces() {
    const embeddings = selfies.embeddings()
    if (embeddings.length) game.send({ t: 'faces', embeddings })
  }
  // also after "ready": a selfie can finish its check later, or be retaken
  let sentFaces = ''
  $effect(() => {
    const key = selfies
      .embeddings($mySelfies)
      .map((e) => new Float32Array(e)[0])
      .join()
    if (key !== sentFaces && $ui.stage === 'joined') {
      sentFaces = key
      untrack(sendFaces)
    }
  })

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

  /** last step for players: mark this phone as ready */
  function finishProfile() {
    game.send({ t: 'profile', avatar: selfies.avatar() })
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
    <div class="col">
      <Profile {selfies} ondone={finishProfile} />
      {@render roleSwitch()}
      {#if !$ui.online}<div class="err center">
          Connection lost, reconnecting…{#if $ui.error}
            ({describeNetError($ui.error)} [{$ui.error}]){/if}
        </div>{/if}
    </div>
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
        {#if $ui.me.role === 'player'}
          {@const has = $mySelfies.some(usable)}
          <button type="button" class={has ? 'ghost small' : 'primary small'} onclick={() => game.send({ t: 'role', role: 'player' })}>
            <Icon name="camera" />
            {has ? 'Change my selfies' : 'Add a selfie'}
          </button>
        {/if}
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
