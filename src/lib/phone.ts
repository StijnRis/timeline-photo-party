import { writable, type Writable } from 'svelte/store'
import type { ClientGame } from './client'
import { analyzeFile, IMAGE_RE, readMeta, resizeToJpeg } from './analyze'
import { loadHuman } from './faces'
import type { MetaItem } from './types'
import { loadPhonePhotos, savePhonePhoto } from './persist'

const SCAN_WORKERS = 8
/** photos a phone analyses at the same time */
const SCAN_PARALLEL = 3

export const photoId = (f: File) => `${f.size.toString(36)}${f.lastModified.toString(36)}`

export interface UndatedItem {
  id: string
  url: string
  manual: number | null
}

export interface PhoneState {
  analysing: boolean
  done: number
  total: number
  stored: number
  acked: number
  /** photos the host refused because it keeps at most `limit` per player */
  refused: number
  limit: number
  /** photos fully analysed so far (only the ones the host picked) */
  analysed: number
  skipped: number
  faces: boolean | null
  startedAt: number
  /** when the scan ended (0 while it runs) */
  endedAt: number
  /** photos handed to the connection */
  sent: number
  /** average time to read one file header, in ms */
  readMs: number
  undated: UndatedItem[]
  served: number
  note: string
}

/**
 * Everything a phone knows about the photos it shares. Analysis and tiny previews are
 * sent to the host straight away; the full photo stays on the phone until the host picks it.
 */
export class PhoneLibrary {
  /** location is only sent when the game mode needs it (map modes) */
  needGps = false
  private gpsById = new Map<string, MetaItem['gps']>()
  state: Writable<PhoneState>
  private files = new Map<string, File>()
  private metas = new Map<string, MetaItem>()
  private acked = new Set<string>()
  private waiting = new Map<string, File>()
  private stop = false
  private wake: { release(): Promise<void> } | null = null
  private cur: PhoneState

  constructor() {
    this.cur = {
      analysing: false,
      done: 0,
      total: 0,
      stored: 0,
      acked: 0,
      refused: 0,
      limit: 0,
      analysed: 0,
      skipped: 0,
      faces: null,
      startedAt: 0,
      endedAt: 0,
      sent: 0,
      readMs: 0,
      undated: [],
      served: 0,
      note: '',
    }
    this.state = writable(this.cur)
  }

  private set(p: Partial<PhoneState>) {
    this.cur = { ...this.cur, ...p }
    this.state.set(this.cur)
  }

  /** after a refresh: take back the photos that were picked for the game before */
  async restore(code: string) {
    for (const p of await loadPhonePhotos(code)) {
      if (this.files.has(p.meta.id)) continue
      this.files.set(p.meta.id, p.file)
      this.metas.set(p.meta.id, p.meta)
      this.gpsById.set(p.meta.id, p.meta.gps)
    }
    this.set({ stored: this.metas.size })
  }

  /** the host confirmed these ids */
  ack(ids: string[], refused: string[] = [], limit = 0) {
    for (const id of ids) this.acked.add(id)
    this.set({ acked: this.acked.size - refused.length, refused: refused.length, limit })
  }

  markHave(ids: string[]) {
    this.ack(ids)
  }

  cancel() {
    this.stop = true
  }

  async addFiles(files: File[], game: ClientGame) {
    this.stop = false
    files = files.filter((f) => IMAGE_RE.test(f.name) || f.type.startsWith('image/'))
    const fresh = files.filter((f) => !this.files.has(photoId(f)))
    this.set({
      analysing: true,
      done: 0,
      total: fresh.length,
      startedAt: Date.now(),
      endedAt: 0,
      sent: 0,
      readMs: 0,
      note: fresh.length < files.length ? `${files.length - fresh.length} already added` : '',
    })
    try {
      this.wake = await (navigator as any).wakeLock?.request('screen')
    } catch {
      /* optional */
    }
    let batch: MetaItem[] = []
    let sent = 0
    const flush = () => {
      if (!batch.length) return
      game.send({ t: 'meta', items: batch })
      sent += batch.length
      batch = []
    }
    let done = 0
    let skipped = 0
    let readTotal = 0
    const report = (running: boolean) => {
      const s = this.cur
      const elapsedMs = Date.now() - s.startedAt
      game.send({ t: 'progress', p: { done: s.done, total: s.total, sent: s.sent, elapsedMs, readMs: s.readMs, running } })
    }
    const sync = () => {
      this.set({ done, skipped: this.cur.skipped + skipped, stored: this.metas.size, sent, readMs: done ? readTotal / done : 0 })
      report(true)
    }
    const queue = fresh.slice().reverse()
    const worker = async () => {
      for (let file = queue.pop(); file && !this.stop; file = queue.pop()) {
        const id = photoId(file)
        try {
          // quick scan: only the file header (date, place), nothing is decoded
          const t0 = performance.now()
          const { date, gps } = await readMeta(file)
          readTotal += performance.now() - t0
          this.files.set(id, file)
          if (date == null) {
            this.waiting.set(id, file)
            this.set({ undated: [...this.cur.undated, { id, url: URL.createObjectURL(file), manual: null }] })
          } else {
            const meta = this.lightMeta(id, date, true, 'exif', gps)
            this.metas.set(id, meta)
            batch.push(meta)
            if (batch.length >= 50) flush()
          }
        } catch {
          skipped++
        }
        if (++done % 50 === 0) {
          game.ping()
          sync()
          skipped = 0
        }
      }
    }
    await Promise.all(Array.from({ length: SCAN_WORKERS }, worker))
    flush()
    this.set({ done, skipped: this.cur.skipped + skipped, stored: this.metas.size, sent, readMs: done ? readTotal / done : 0 })
    this.set({ analysing: false, endedAt: Date.now(), note: this.stop ? 'Stopped' : '' })
    report(false)
    this.wake?.release().catch(() => {})
  }

  private lightMeta(id: string, date: number, hasTime: boolean, dateSource: MetaItem['dateSource'], gps: MetaItem['gps']): MetaItem {
    this.gpsById.set(id, gps ?? null)
    return { id, date, hasTime, dateSource, gps: this.needGps ? (gps ?? null) : null }
  }

  /**
   * The host may switch to a map mode after photos were already shared without a location.
   * Then the locations are sent afterwards (the host fills them in), and only then.
   */
  setNeedGps(on: boolean, game: ClientGame) {
    if (on === this.needGps) return
    this.needGps = on
    if (!on) return
    const updates: MetaItem[] = []
    for (const m of this.metas.values()) {
      const gps = this.gpsById.get(m.id)
      if (gps && !m.gps) {
        m.gps = gps
        updates.push(m)
      }
    }
    for (let i = 0; i < updates.length; i += 8) game.send({ t: 'meta', items: updates.slice(i, i + 8) })
  }

  /** the user typed an approximate month for a photo without EXIF date */
  async setManual(id: string, month: string, game: ClientGame) {
    const w = this.waiting.get(id)
    const m = /^(\d{4})-(\d{2})$/.exec(month)
    if (!w || !m) return
    const date = new Date(Number(m[1]), Number(m[2]) - 1, 15, 12).getTime()
    const meta = this.lightMeta(id, date, false, 'manual', (await readMeta(w)).gps)
    this.metas.set(id, meta)
    this.waiting.delete(id)
    this.set({ undated: this.cur.undated.filter((u) => u.id !== id), stored: this.metas.size })
    game.send({ t: 'meta', items: [meta] })
  }

  skipUndated(id: string) {
    this.waiting.delete(id)
    this.set({ undated: this.cur.undated.filter((u) => u.id !== id) })
  }

  /** after a reconnect: send everything the host has not acknowledged */
  resend(game: ClientGame) {
    const todo = [...this.metas.values()].filter((m) => !this.acked.has(m.id))
    for (let i = 0; i < todo.length; i += 8) game.send({ t: 'meta', items: todo.slice(i, i + 8) })
  }

  /** The host picked these photos: the slow analysis (decoding, preview, faces) happens only for them. */
  async scan(game: ClientGame, ids: string[], withFaces: boolean) {
    const ready = withFaces && !!(await loadHuman((n) => this.set({ note: n })))
    if (withFaces) this.set({ faces: ready, note: '' })
    const queue = ids.slice().reverse()
    const worker = async () => {
      for (let id = queue.pop(); id !== undefined; id = queue.pop()) await this.scanOne(game, id, ready)
    }
    await Promise.all(Array.from({ length: SCAN_PARALLEL }, worker))
  }

  private async scanOne(game: ClientGame, id: string, ready: boolean) {
    {
      const file = this.files.get(id)
      const light = this.metas.get(id)
      if (!file || !light) {
        game.send({ t: 'photo-missing', id })
        return
      }
      void savePhonePhoto(game.code, id, { file, meta: light })
      try {
        const a = await analyzeFile(file, { faces: ready, allowFileDate: false })
        const thumb = await (await resizeToJpeg(file, 256, 0.6)).arrayBuffer()
        const meta: MetaItem = {
          ...light,
          hash: a.hash,
          sharp: a.sharp,
          w: a.w,
          h: a.h,
          faces: a.faces.map((f) => f.buffer.slice(0) as ArrayBuffer),
          thumb,
        }
        this.metas.set(id, meta)
        game.send({ t: 'meta', items: [meta] })
        this.set({ analysed: this.cur.analysed + 1 })
      } catch {
        game.send({ t: 'photo-missing', id })
        this.set({ skipped: this.cur.skipped + 1 })
      }
    }
  }

  /** the host picked one of our photos: send the full (resized) image */
  async provide(game: ClientGame, id: string) {
    const file = this.files.get(id)
    if (!file) return game.send({ t: 'photo-missing', id })
    try {
      const blob = await resizeToJpeg(file, 2560, 0.92)
      game.send({ t: 'photo-data', id, data: await blob.arrayBuffer() })
      this.set({ served: this.cur.served + 1 })
    } catch {
      game.send({ t: 'photo-missing', id })
    }
  }

  get count() {
    return this.files.size
  }
}
