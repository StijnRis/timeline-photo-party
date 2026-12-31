<script lang="ts">
  import { onMount } from 'svelte'
  import L from 'leaflet'
  import 'leaflet/dist/leaflet.css'
  import type { LatLon } from '../lib/types'
  import { PIN_COLOR, type MapMarker } from '../lib/markers'

  let {
    pick = false,
    value = null,
    markers = [],
    height = 'min(62dvh, 640px)',
    onpick,
  }: {
    /** tapping the map drops a pin */
    pick?: boolean
    value?: LatLon | null
    markers?: MapMarker[]
    height?: string
    onpick?: (pos: LatLon) => void
  } = $props()

  let el: HTMLDivElement
  let map: L.Map | undefined
  let layer: L.LayerGroup | undefined
  let pin: L.Marker | undefined
  /** what the view was last fitted to: redraws with the same spots must not undo the player's zoom */
  let fitted = ''

  function fit() {
    if (markers.length)
      map?.fitBounds(L.latLngBounds(markers.map((m) => [m.lat, m.lon] as [number, number])), { padding: [50, 50], maxZoom: 12, animate: false })
  }

  const dot = (color: string, truth?: boolean) =>
    L.divIcon({
      className: 'gm-icon',
      html: `<span class="gm-dot${truth ? ' truth' : ''}" style="background:${color}"></span>`,
      iconSize: [0, 0],
    })

  onMount(() => {
    map = L.map(el, { worldCopyJump: true, minZoom: 1, zoomControl: !pick, attributionControl: true }).setView([30, 10], 2)
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: '© OpenStreetMap',
    }).addTo(map)
    layer = L.layerGroup().addTo(map)
    if (pick) map.on('click', (e: L.LeafletMouseEvent) => onpick?.({ lat: e.latlng.lat, lon: ((((e.latlng.lng + 180) % 360) + 360) % 360) - 180 }))
    // the box changes size while the screen lays out (or the phone is turned)
    const resize = new ResizeObserver(() => {
      map?.invalidateSize()
      fit()
    })
    resize.observe(el)
    return () => {
      resize.disconnect()
      map?.remove()
    }
  })

  $effect(() => {
    if (!map || !layer) return
    layer.clearLayers()
    for (const m of markers) {
      const mk = L.marker([m.lat, m.lon], { icon: dot(m.color, m.truth), interactive: false, zIndexOffset: m.truth ? 1000 : 0 })
      mk.bindTooltip(m.label, { permanent: true, direction: 'top', offset: [0, -8], className: 'gm-tip' })
      mk.addTo(layer)
    }
    if (markers.length) {
      const truth = markers.find((m) => m.truth)
      if (truth) {
        // dashed lines from every guess to the real spot
        for (const m of markers)
          if (!m.truth)
            L.polyline(
              [
                [m.lat, m.lon],
                [truth.lat, truth.lon],
              ],
              { color: m.color, weight: 2, dashArray: '6 6', opacity: 0.8 },
            ).addTo(layer)
      }
    }
    const key = markers.map((m) => `${m.lat},${m.lon}`).join(' ')
    if (key !== fitted) {
      fitted = key
      fit()
    }
  })

  $effect(() => {
    if (!map) return
    pin?.remove()
    pin = undefined
    if (value) pin = L.marker([value.lat, value.lon], { icon: dot(PIN_COLOR), interactive: false }).addTo(map)
  })
</script>

<div bind:this={el} class="geomap" style="height:{height}"></div>

<style>
  .geomap {
    width: 100%;
    border-radius: 12px;
    overflow: hidden;
    background: var(--card);
    z-index: 0;
    position: relative;
  }
  :global(.gm-dot) {
    position: absolute;
    width: 18px;
    height: 18px;
    margin: -9px 0 0 -9px;
    border-radius: 50%;
    border: 2px solid var(--text);
    display: grid;
    place-items: center;
  }
  :global(.gm-dot.truth) {
    width: 26px;
    height: 26px;
    margin: -13px 0 0 -13px;
  }
  :global(.gm-tip) {
    background: var(--bg);
    color: var(--text);
    border: 0;
    font-weight: 500;
    font-size: 12px;
    box-shadow: none;
    padding: 1px 6px;
  }
  :global(.gm-tip::before) {
    display: none;
  }
</style>
