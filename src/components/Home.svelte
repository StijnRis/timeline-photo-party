<script lang="ts">
  import Icon from './Icon.svelte'
  import { normalizeCode } from '../lib/format'
  import { lastRoom } from '../lib/client'
  import { joinLink } from '../lib/net'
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
    const m = /#\/join\/([A-Za-z0-9]+)(?:\/([\w-]+))?(\?pw=[^\s&#]*)?/.exec(code)
    const c = normalizeCode(m ? m[1] : code)
    if (c.length >= 4) location.hash = `#/join/${c}${m?.[2] ? `/${m[2]}` : ''}${m?.[3] ?? ''}`
  }
</script>

<div class="narrow col" style="min-height:100dvh;justify-content:center;gap:20px">
  <div class="col">
    <h1 class="brand"><Icon name="camera" size={32} /> Timeline Photo Party</h1>
    <p style="font-size:1.1rem;margin:0">
      A party game for friends in the same room: guess <b>when</b> (or <b>where</b>) each other's photos were taken. Inspired by Hitster, but played with your
      own camera rolls.
    </p>
    <ol class="how muted">
      <li><b>One screen hosts.</b> A TV or laptop shows a QR code.</li>
      <li><b>Everyone joins with their phone</b> and shares photos. Nothing is uploaded to a server.</li>
      <li><b>Take turns.</b> The screen shows a photo, you place it on your timeline. First to fill their timeline wins.</li>
    </ol>
  </div>

  {#if back}
    <a class="btn primary big center" href={joinLink(back.code, back.fp, back.password)} style="text-decoration:none">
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

<style>
  .how {
    margin: 0;
    padding-left: 1.2rem;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .how b {
    color: var(--text);
  }
</style>
