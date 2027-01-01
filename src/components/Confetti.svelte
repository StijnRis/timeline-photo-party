<script lang="ts">
  /** One burst of paper, falling once. */
  const COLORS = ['#f0a23b', '#5aa9e6', '#4cc38a', '#e5484d', '#efe9de']
  const bits = Array.from({ length: 90 }, (_, i) => ({
    left: Math.random() * 100,
    delay: Math.random() * 1.2,
    time: 2.5 + Math.random() * 2,
    turn: Math.random() * 900 - 450,
    color: COLORS[i % COLORS.length],
  }))
</script>

<div class="confetti" aria-hidden="true">
  {#each bits as b}
    <i style="left:{b.left}%;background:{b.color};animation-delay:{b.delay}s;animation-duration:{b.time}s;--turn:{b.turn}deg"></i>
  {/each}
</div>

<style>
  .confetti {
    position: fixed;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
    z-index: 15;
  }
  i {
    position: absolute;
    top: -20px;
    width: 9px;
    height: 14px;
    animation: fall linear both;
  }
  @keyframes fall {
    to {
      transform: translateY(105vh) rotate(var(--turn));
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .confetti {
      display: none;
    }
  }
</style>
