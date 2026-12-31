<script lang="ts">
  import type { HostGame } from '../lib/host'
  import type { GameMode, PhotoMode } from '../lib/types'

  let { game }: { game: HostGame } = $props()
  // svelte-ignore state_referenced_locally
  const ui = game.ui
  const s = $derived($ui.snap.settings)
  const num = (k: keyof typeof s) => (e: Event) => game.setSettings({ [k]: Number((e.target as HTMLInputElement).value) })
  const modeText: Record<PhotoMode, string> = {
    mixed: 'Most photos are random, some are photos you are in.',
    'never-self': 'You never get photos you uploaded or are in.',
    'always-self': 'You only get photos you are in (needs selfies to work well, ideally 3).',
  }
</script>

<div class="col">
  <fieldset>
    <legend>Rules</legend>
    <div class="grid">
      <div class="field wide">
        <label for="gm">Game mode</label>
        <select
          id="gm"
          value={s.gameMode}
          disabled={$ui.snap.phase !== 'lobby'}
          onchange={(e) => game.setSettings({ gameMode: (e.target as HTMLSelectElement).value as GameMode })}
        >
          <option value="timeline">Timeline: place the photo by date</option>
          <option value="map">Map: your cards sit on a map, pin the new one closer than all of them</option>
          <option value="versus">Map versus: everybody pins at once, closest wins</option>
        </select>
        {#if $ui.snap.phase !== 'lobby'}<small>Can only be changed before the game starts.</small>{:else if s.gameMode !== 'timeline'}<small>
            Map modes only use photos with a location; the others are left out. The location is shown on the map after every round.
          </small>{:else}<small>Only photos with a date are used; the others are left out.</small>{/if}
      </div>
      <div class="field wide">
        <label for="mode">Which photos does a player get?</label>
        <select id="mode" value={s.photoMode} onchange={(e) => game.setSettings({ photoMode: (e.target as HTMLSelectElement).value as PhotoMode })}>
          <option value="mixed">A mix</option>
          <option value="never-self">Never my own</option>
          <option value="always-self">Always photos I’m in</option>
        </select>
        <small>{modeText[s.photoMode]}</small>
      </div>
      <div class="field">
        <label for="win">Cards to win</label><input id="win" type="number" min="3" max="30" value={s.cardsToWin} onchange={num('cardsToWin')} /><small>
          First to this many wins.
        </small>
      </div>
      <div class="field">
        <label for="sc">Starting cards</label><input id="sc" type="number" min="1" max="3" value={s.startingCards} onchange={num('startingCards')} /><small>
          Anchor photos with the date visible.
        </small>
      </div>
      <div class="field">
        <label for="ts">Seconds to place</label><input id="ts" type="number" min="5" max="120" value={s.turnSeconds} onchange={num('turnSeconds')} /><small>
          Starts when the photo appears.
        </small>
      </div>
      <div class="field">
        <label for="cs">Challenge window (s)</label><input
          id="cs"
          type="number"
          min="0"
          max="60"
          value={s.challengeSeconds}
          onchange={num('challengeSeconds')}
        /><small>0 turns challenges off.</small>
      </div>
      <label class="field check">
        <input type="checkbox" checked={s.autoAdvance} onchange={(e) => game.setSettings({ autoAdvance: (e.target as HTMLInputElement).checked })} />
        <span>Auto advance<small>The big screen moves on by itself after each reveal, so nobody has to press buttons.</small></span>
      </label>
      <div class="field">
        <label for="tk">Challenge tokens</label><input id="tk" type="number" min="0" max="10" value={s.tokens} onchange={num('tokens')} /><small>
          Per player, one per challenge.
        </small>
      </div>
    </div>
  </fieldset>

  <fieldset>
    <legend>Photos</legend>
    <div class="grid">
      <div class="field">
        <label for="ld">Photos in the game</label><input id="ld" type="number" min="10" max="2000" value={s.deckSize} onchange={num('deckSize')} /><small>
          Picked from everything shared: varied dates, no duplicates, balanced between people.
        </small>
      </div>
      <div class="field">
        <label for="gap">Keep apart (days)</label><input id="gap" type="number" min="0" max="60" value={s.minGapDays} onchange={num('minGapDays')} /><small>
          Avoid photos this close in date to a card you have.
        </small>
      </div>
      <div class="field">
        <label for="ft">Face match: {s.faceThreshold.toFixed(2)}</label><input
          id="ft"
          type="range"
          min="0.3"
          max="0.8"
          step="0.01"
          value={s.faceThreshold}
          oninput={(e) => {
            num('faceThreshold')(e)
            game.refreshStats()
          }}
        /><small>Lower finds more faces but makes mistakes.</small>
      </div>
      <label class="field check wide">
        <input
          type="checkbox"
          checked={s.famous}
          disabled={$ui.snap.phase !== 'lobby'}
          onchange={(e) => game.setSettings({ famous: (e.target as HTMLInputElement).checked })}
        />
        <span>
          Play with famous pictures instead of our own photos<small>
            Thousands of well-known paintings and photographs from Wikimedia Commons, placed by year. Nobody has to share photos. Timeline game only; this
            screen needs internet.
          </small>
        </span>
      </label>
      <label class="field check">
        <input type="checkbox" checked={s.allowFileDates} onchange={(e) => game.setSettings({ allowFileDates: (e.target as HTMLInputElement).checked })} />
        <span>Use file date when a folder photo has no EXIF date<small>Set before loading the folder.</small></span>
      </label>
    </div>
  </fieldset>

  <fieldset>
    <legend>Room</legend>
    <div class="grid">
      <label class="field check">
        <input type="checkbox" checked={s.requireApproval} onchange={(e) => game.setSettings({ requireApproval: (e.target as HTMLInputElement).checked })} />
        <span>I approve every join request<small>Keeps strangers out.</small></span>
      </label>
      <label class="field check">
        <input type="checkbox" checked={s.allowAudience} onchange={(e) => game.setSettings({ allowAudience: (e.target as HTMLInputElement).checked })} />
        <span>Allow spectators<small>They can vote, react and share photos.</small></span>
      </label>
      <div class="field">
        <label for="pw">Room password</label><input
          id="pw"
          value={s.password}
          oninput={(e) => game.setSettings({ password: (e.target as HTMLInputElement).value })}
          placeholder="none"
        /><small>Random 4 digits by default. Players need it to join.</small>
      </div>
    </div>
  </fieldset>
</div>

<style>
  fieldset {
    border: 1px solid var(--line);
    border-radius: 12px;
    padding: 12px 16px 16px;
    margin: 0;
  }
  legend {
    padding: 0 0.5rem;
    font-weight: 500;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
    gap: 16px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }
  .field.wide {
    grid-column: 1 / -1;
  }
  .field small {
    color: var(--muted);
    font-size: 0.75rem;
    line-height: 1.3;
  }
  .field.check {
    flex-direction: row;
    align-items: flex-start;
    gap: 0.6rem;
    color: var(--text);
    font-size: 0.95rem;
  }
  .field.check span {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
</style>
