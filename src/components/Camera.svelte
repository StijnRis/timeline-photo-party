<script lang="ts">
  import { onMount } from 'svelte'
  import Icon from './Icon.svelte'
  import { drawScaled } from '../lib/analyze'

  let {
    hint,
    onshot,
    onclose,
    onfail,
  }: {
    hint: string
    onshot: (photo: HTMLCanvasElement) => void
    onclose: () => void
    /** the camera cannot be used, with the raw error type */
    onfail: (error: string) => void
  } = $props()

  let video: HTMLVideoElement
  let ready = $state(false)

  // the camera runs inside the page: opening the phone's camera app can make the browser reload it
  onMount(() => {
    let stream: MediaStream | null = null
    let closed = false
    const stop = () => stream?.getTracks().forEach((t) => t.stop())
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false })
        if (closed) return stop()
        video.srcObject = stream
        await video.play()
      } catch (e) {
        if (!closed) onfail((e as Error)?.name ?? String(e))
      }
    })()
    return () => {
      closed = true
      stop()
    }
  })
</script>

<div class="camera col" role="dialog" aria-label="Take a selfie">
  <b class="center">{hint}</b>
  <video bind:this={video} playsinline muted onloadeddata={() => (ready = true)}></video>
  {#if !ready}<div class="muted center">Starting the camera… allow it if your phone asks.</div>{/if}
  <button type="button" class="primary big" disabled={!ready} onclick={() => onshot(drawScaled(video, video.videoWidth, video.videoHeight))}>
    <Icon name="camera" /> Take the picture
  </button>
  <button type="button" class="ghost" onclick={onclose}>Cancel</button>
</div>

<style>
  .camera {
    position: fixed;
    inset: 0;
    z-index: 30;
    padding: 16px;
    justify-content: center;
    align-items: center;
    background: var(--bg);
  }
  video {
    width: min(100%, 520px);
    min-height: 0;
    flex: 0 1 auto;
    aspect-ratio: 3 / 4;
    object-fit: cover;
    border-radius: 50% / 40%;
    background: var(--card);
    transform: scaleX(-1); /* like a mirror */
  }
  button {
    width: min(100%, 520px);
  }
</style>
