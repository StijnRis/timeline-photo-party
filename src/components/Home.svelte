<script lang="ts">
  import Icon from './Icon.svelte'
  import { normalizeCode } from '../lib/format'
  import { lastRoom } from '../lib/client'
  import { HostGame } from '../lib/host'
  import { loadSession } from '../lib/persist'
  const back = lastRoom()
  let hosting = $state('')
  void loadSession().then((s) => (hosting = s?.code ?? ''))

  /** hosting again from the home screen always starts a new room; going back to the old one is the link above */
  async function host(e: Event) {
    e.preventDefault()
    await HostGame.discardSaved()
    location.hash = '#/host'
  }
  let code = $state('')
  function join(e: Event) {
    e.preventDefault()
    // a pasted join link carries the host fingerprint after the code
    const m = /#\/join\/([A-Za-z0-9]+)(?:\/([\w-]+))?/.exec(code)
    const c = normalizeCode(m ? m[1] : code)
    if (c.length >= 4) location.hash = `#/join/${c}${m?.[2] ? `/${m[2]}` : ''}`
  }
</script>

<div class="narrow col" style="min-height:100dvh;justify-content:center;gap:20px">
  <div>
    <h1 class="brand"><Icon name="camera" size={32} /> Timeline Photo Party</h1>
    <p class="muted">
      Put your own photos in the right order. The big screen shows a photo, you decide where it belongs on your timeline. Inspired by Hitster, played with your
      friends' camera rolls.
    </p>
  </div>

  {#if back}
    <a class="btn primary big center" href="#/join/{back.code}{back.fp ? `/${back.fp}` : ''}" style="text-decoration:none">
      <Icon name="undo" /> Back to room <span class="code">{back.code}</span>
    </a>
  {/if}

  {#if hosting}
    <a class="btn primary big center" href="#/host/{hosting}" style="text-decoration:none">
      <Icon name="undo" /> Back to your hosted room <span class="code">{hosting}</span>
    </a>
  {/if}

  <form class="panel col" onsubmit={join}>
    <label for="code">Join a game with a room code or pasted link</label>
    <input id="code" bind:value={code} placeholder="a1b2c3d4e5" autocomplete="off" autocapitalize="none" class="code center" style="font-size:1.5rem" />
    <button class="primary big" disabled={code.trim().length < 4}>Join</button>
  </form>

  <a class="btn center" href="#/host" onclick={host} style="text-decoration:none">
    <Icon name="monitor" /> Host a game on this screen
  </a>

  <p class="muted" style="font-size:.875rem">Photos never touch a server. They go straight from phones to the host screen and vanish when the tab closes.</p>
</div>
