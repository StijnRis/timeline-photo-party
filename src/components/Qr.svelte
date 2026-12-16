<script lang="ts">
  import QRCode from 'qrcode'
  let { text, size = 220 }: { text: string; size?: number } = $props()
  let url = $state('')
  $effect(() => {
    QRCode.toDataURL(text, { margin: 1, width: size * 2, color: { dark: '#14102b', light: '#ffffff' } }).then((u) => (url = u))
  })
</script>

{#if url}<img
    src={url}
    alt="QR code to join"
    width={size}
    height={size}
    style="border-radius:16px;background:#fff;padding:6px;max-width:100%;height:auto;aspect-ratio:1"
  />{/if}
