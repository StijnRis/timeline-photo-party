<script lang="ts">
  /** Counts down from `ms` measured at `at` (performance.now()). */
  let { ms, at, total = null, paused = false }: { ms: number | null; at: number; total?: number | null; paused?: boolean } = $props()
  let left = $state<number | null>(null)
  $effect(() => {
    if (ms == null) {
      left = null
      return
    }
    const tick = () => (left = paused ? ms : Math.max(0, ms - (performance.now() - at)))
    tick()
    const i = setInterval(tick, 100)
    return () => clearInterval(i)
  })
</script>

{#if left != null}
  <div class="timer" class:low={left < 5000} aria-label="time left">
    <b>{Math.ceil(left / 1000)}</b>
    {#if total}<div class="bar"><i style="width:{Math.min(100, (left / total) * 100)}%"></i></div>{/if}
  </div>
{/if}

<style>
  .timer {
    display: inline-flex;
    flex-direction: column;
    gap: 4px;
    min-width: 64px;
    text-align: center;
  }
  b {
    font-size: 2rem;
    font-variant-numeric: tabular-nums;
  }
  .low b {
    color: var(--red);
    animation: pulse 0.5s infinite alternate;
  }
  @keyframes pulse {
    to {
      transform: scale(1.15);
    }
  }
</style>
