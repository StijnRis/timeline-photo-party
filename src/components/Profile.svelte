<script lang="ts">
  import Icon from './Icon.svelte'
  import Camera from './Camera.svelte'
  import { photoCanvas } from '../lib/analyze'
  import { SELFIE_STEPS, usable, type Selfies } from '../lib/selfies'

  /** The last step of joining: pictures of yourself, then "ready". */
  let { selfies, ondone }: { selfies: Selfies; ondone: () => void } = $props()
  // svelte-ignore state_referenced_locally
  const list = selfies.list
  // svelte-ignore state_referenced_locally
  const status = selfies.status

  const nextSlot = $derived($list.findIndex((s) => !usable(s)))
  const taken = $derived($list.filter(usable).length)
  const failed = $derived($list.some((s) => s?.state === 'noface'))
  const problem = $derived($list.find((s) => s?.error)?.error)

  /** the slot the in-page camera is filling */
  let shooting = $state<number | null>(null)
  /** why the in-page camera cannot be used; the phone's own camera app is used then */
  let cameraError = $state('')
  let readError = $state('')

  async function pick(e: Event, slot: number) {
    const input = e.target as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    readError = ''
    try {
      await selfies.add(slot, await photoCanvas(file, 960))
    } catch (err) {
      readError = (err as Error)?.name ?? String(err)
    }
  }
  const slotOrFirst = $derived(Math.max(0, nextSlot))
</script>

{#snippet fileInput(slot: number, camera: boolean)}
  <input type="file" accept="image/*" capture={camera ? 'user' : undefined} class="hidden" onchange={(e) => pick(e, slot)} />
{/snippet}

<div class="col">
  <h1>Show your face</h1>
  <div class="panel col">
    <p style="margin:0">
      <b>Take a selfie</b> so your friends see who is who, and the game knows which photos you are in. Three different ones work best.
    </p>
    <div class="row" style="gap:.6rem;flex-wrap:nowrap">
      {#each $list as s, i}
        <button
          type="button"
          class="selfie"
          class:ok={usable(s)}
          class:bad={s?.state === 'noface'}
          class:next={i === nextSlot}
          aria-label="Selfie {i + 1}"
          onclick={() => (shooting = i)}
        >
          {#if s}<img src={s.url} alt="" />{:else}<Icon name="camera" size={24} />{/if}
          <small>{s?.state === 'checking' ? 'checking…' : i + 1}</small>
        </button>
      {/each}
    </div>
    {#if nextSlot >= 0}
      <div style="color:var(--accent)">Selfie {nextSlot + 1}: {SELFIE_STEPS[nextSlot]}.</div>
    {:else}
      <div style="color:var(--green)">All three done. Tap one to retake it.</div>
    {/if}
    {#if failed}<div class="err">No face found in a selfie. Face the light, come a bit closer and try again.</div>{/if}
    {#if problem}<div class="muted">Face recognition does not work on this phone right now, you can still play ({problem}).</div>{/if}
    {#if readError}<div class="err">Could not read that photo, try another one ({readError}).</div>{/if}
    {#if cameraError}<div class="err">
        The camera could not be opened here ({cameraError}). The button below uses your phone’s camera app instead.
      </div>{/if}
    {#if $status}<div class="muted" style="font-size:.85rem">{$status} You don’t have to wait for this.</div>{/if}

    {#if nextSlot >= 0}
      {@const label = taken ? `Take selfie ${nextSlot + 1}` : 'Take a selfie'}
      {#if cameraError}
        <label class="btn primary big"><Icon name="camera" /> {label}{@render fileInput(slotOrFirst, true)}</label>
      {:else}
        <button type="button" class="primary big" onclick={() => (shooting = slotOrFirst)}><Icon name="camera" /> {label}</button>
      {/if}
      <label class="btn ghost small"><Icon name="image" /> Choose a photo of yourself instead{@render fileInput(slotOrFirst, false)}</label>
    {/if}
    <div class="muted" style="font-size:.78rem">
      Your face is analysed on this phone. Only a small picture and a list of numbers go to the host screen, and they are forgotten when the game ends.
    </div>
  </div>
  {#if taken}
    <button type="button" class="big" class:primary={nextSlot < 0} onclick={ondone}>I’m ready</button>
  {:else}
    <button type="button" class="ghost small" onclick={ondone}>Continue without a selfie</button>
  {/if}
</div>

{#if shooting !== null}
  {@const slot = shooting}
  <Camera
    hint={SELFIE_STEPS[slot]}
    onshot={(photo) => {
      void selfies.add(slot, photo) // before closing: 'slot' follows 'shooting'
      shooting = null
    }}
    onclose={() => (shooting = null)}
    onfail={(e) => {
      shooting = null
      cameraError = e
    }}
  />
{/if}

<style>
  .hidden {
    display: none;
  }
  label.btn {
    cursor: pointer;
  }
  .selfie {
    position: relative;
    flex: 1;
    aspect-ratio: 1;
    padding: 0;
    border-radius: 12px;
    border: 1px dashed var(--muted);
    overflow: hidden;
    background: var(--raised);
  }
  .selfie img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .selfie.next {
    border-color: var(--accent);
  }
  .selfie.ok {
    border: 2px solid var(--green);
  }
  .selfie.bad {
    border: 2px solid var(--red);
  }
  .selfie small {
    position: absolute;
    top: 8px;
    left: 8px;
    font-size: 0.8rem;
    color: var(--text);
    background: var(--bg);
    padding: 0 6px;
    border-radius: 4px;
  }
</style>
