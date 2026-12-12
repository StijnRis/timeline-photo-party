<script lang="ts">
  import { normalizeCode } from '../lib/format'
  let code = $state('')
  function join(e: Event) {
    e.preventDefault()
    const c = normalizeCode(code)
    if (c.length >= 4) location.hash = `#/join/${c}`
  }
</script>

<div class="narrow col" style="min-height:100dvh;justify-content:center">
  <div class="center">
    <div style="font-size:3.4rem">📸</div>
    <h1>Timeline Photo Party</h1>
    <p class="muted">
      Put your own photos in the right order. The big screen shows a photo, you decide where it belongs on your timeline.
      Inspired by Hitster, played with your friends' camera rolls.
    </p>
  </div>

  <form class="panel col" onsubmit={join}>
    <label for="code">Join a game with a room code</label>
    <input id="code" bind:value={code} placeholder="ABC123" maxlength="8" autocomplete="off" autocapitalize="characters" class="code center" style="font-size:1.6rem" />
    <button class="pink big" disabled={normalizeCode(code).length < 4}>Join</button>
  </form>

  <a class="btn ghost center" href="#/host" style="text-decoration:none;color:var(--text);border:2px solid var(--line);background:transparent">
    🖥️ Host a game on this screen
  </a>

  <p class="muted center" style="font-size:.85rem">
    Photos never touch a server. They go straight from phones to the host screen and vanish when the tab closes.
  </p>
</div>
