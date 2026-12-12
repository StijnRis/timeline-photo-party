import { writable, type Writable } from 'svelte/store'
import type { ClientGame } from './client'
import { analyzeFile, facesOf, IMAGE_RE, resizeToJpeg, type Analysis } from './analyze'
import { loadHuman } from './faces'
import type { MetaItem } from './types'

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
  /** photos face-scanned so far (only the ones the host picked) */
  faceScans: number
  skipped: number
  faces: boolean | null
  startedAt: number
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
  private waiting = new Map<string, { file: File; a: Analysis }>()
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
      faceScans: 0,
      skipped: 0,
      faces: null,
      startedAt: 0,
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

  /** the host confirmed these ids */
  ack(ids: string[]) {
    for (const id of ids) this.acked.add(id)
    this.set({ acked: this.acked.size })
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
      note: fresh.length < files.length ? `${files.length - fresh.length} already added` : '',
    })
    try {
      this.wake = await (navigator as any).wakeLock?.request('screen')
    } catch {
      /* optional */
    }
    let batch: MetaItem[] = []
    const flush = () => {
      if (!batch.length) return
      game.send({ t: 'meta', items: batch })
      batch = []
    }
    let done = 0
    for (const file of fresh) {
      if (this.stop) break
      const id = photoId(file)
      try {
        const a = await analyzeFile(file, { faces: false, allowFileDate: false })
        this.files.set(id, file)
        if (a.date == null) {
          this.waiting.set(id, { file, a })
          this.set({ undated: [...this.cur.undated, { id, url: URL.createObjectURL(file), manual: null }] })
        } else {
          const meta = await this.buildMeta(id, file, a, a.date, a.hasTime, a.dateSource === 'file' ? 'file' : 'exif')
          this.metas.set(id, meta)
          batch.push(meta)
          if (batch.length >= 8) flush()
          this.set({ stored: this.metas.size })
        }
      } catch {
        this.set({ skipped: this.cur.skipped + 1 })
      }
      done++
      game.ping()
      this.set({ done })
    }
    flush()
    this.set({ analysing: false, note: this.stop ? 'Stopped' : '' })
    this.wake?.release().catch(() => {})
  }

  private async buildMeta(id: string, file: File, a: Analysis, date: number, hasTime: boolean, dateSource: MetaItem['dateSource']): Promise<MetaItem> {
    const thumb = await (await resizeToJpeg(file, 256, 0.6)).arrayBuffer()
    this.gpsById.set(id, a.gps ?? null)
    return {
      id,
      date,
      hasTime,
      dateSource,
      gps: this.needGps ? (a.gps ?? null) : null,
      hash: a.hash,
      sharp: a.sharp,
      w: a.w,
      h: a.h,
      faces: [],
      thumb,
    }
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
    const meta = await this.buildMeta(id, w.file, w.a, date, false, 'manual')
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

  /** the host picked these photos for the game: face-scan them (the only face work a phone does) */
  async scanFaces(game: ClientGame, ids: string[]) {
    const ready = !!(await loadHuman((n) => this.set({ note: n })))
    this.set({ faces: ready, note: '' })
    for (const id of ids) {
      const file = this.files.get(id)
      let faces: Float32Array[] = []
      if (ready && file) {
        try {
          faces = await facesOf(file)
        } catch {
          /* unreadable: counts as no faces */
        }
      }
      game.send({ t: 'face-data', items: [{ id, faces: faces.map((f) => f.buffer.slice(0) as ArrayBuffer) }] })
      this.set({ faceScans: this.cur.faceScans + 1 })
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
