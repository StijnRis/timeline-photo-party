import { writable, type Writable } from 'svelte/store'
import type { ClientGame } from './client'
import { analyzeFile, IMAGE_RE, readMeta, resizeToJpeg } from './analyze'
import { loadHuman } from './faces'
import type { MetaItem } from './types'
import { loadPhonePhotos, savePhonePhoto } from './persist'
import { computeStats } from './stats'
import { isZip, unzip } from './zip'

const SCAN_WORKERS = 8
/** photos a phone analyses at the same time */
const SCAN_PARALLEL = 3
/** photos per 'meta' message */
const BATCH = 50

export const photoId = (f: File) => `${f.size.toString(36)}${f.lastModified.toString(36)}`

export interface UndatedItem {
  id: string
  url: string
}

export interface PhoneState {
  analysing: boolean
  done: number
  total: number
  stored: number
  /** how many of the stored photos have a date / a location */
  dated: number
  located: number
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
  state: Writable<PhoneState>
  private files = new Map<string, File>()
  private metas = new Map<string, MetaItem>()
  private acked = new Set<string>()
  private stop = false
  private wake: { release(): Promise<void> } | null = null
  private cur: PhoneState

  constructor() {
    this.cur = {
      analysing: false,
      done: 0,
      total: 0,
      stored: 0,
      dated: 0,
      located: 0,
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
    }
    this.count()
  }

  /** the host confirmed these ids */
  ack(ids: string[], refused: string[] = [], limit = 0) {
    for (const id of ids) this.acked.add(id)
    this.set({ acked: this.acked.size - refused.length, refused: refused.length, limit })
  }

  /** what the stored photos have to offer */
  private count() {
    const s = computeStats([...this.metas.values()].map((m) => ({ owner: '', date: m.date, faces: 0, hasLocation: !!m.gps, people: [] })))
    this.set({ stored: s.total, dated: s.dated, located: s.withLocation })
  }

  private post(game: ClientGame, items: MetaItem[]) {
    for (let i = 0; i < items.length; i += BATCH) game.send({ t: 'meta', items: items.slice(i, i + BATCH) })
  }

  markHave(ids: string[]) {
    this.ack(ids)
  }

  cancel() {
    this.stop = true
  }

  /** the picked photos, including those inside picked zip files */
  private async open(picked: File[]) {
    const files: File[] = []
    const errors: string[] = []
    for (const f of picked) {
      if (isZip(f)) {
        this.set({ analysing: true, done: 0, total: 0, startedAt: Date.now(), endedAt: 0, note: `Opening ${f.name}` })
        try {
          for (const inner of await unzip(f, (name) => IMAGE_RE.test(name))) files.push(inner)
        } catch (e) {
          errors.push(`Could not open ${f.name} (${(e as Error).message})`)
        }
      } else if (IMAGE_RE.test(f.name) || f.type.startsWith('image/')) files.push(f)
    }
    return { files, errors }
  }

  async addFiles(picked: File[], game: ClientGame) {
    this.stop = false
    const { files, errors } = await this.open(picked)
    const fresh = files.filter((f) => !this.files.has(photoId(f)))
    this.set({
      analysing: true,
      done: 0,
      total: fresh.length,
      startedAt: Date.now(),
      endedAt: 0,
      sent: 0,
      readMs: 0,
      note: [...errors, fresh.length < files.length ? `${files.length - fresh.length} already added` : ''].filter(Boolean).join(' · '),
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
      this.post(game, batch)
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
      this.set({ done, skipped: this.cur.skipped + skipped, sent, readMs: done ? readTotal / done : 0 })
      this.count()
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
          const meta: MetaItem = { id, date, hasTime: date != null, dateSource: date != null ? 'exif' : null, gps }
          this.metas.set(id, meta)
          // every photo is sent, with or without a date or location: which ones can be played depends on the game mode
          batch.push(meta)
          if (date == null) this.set({ undated: [...this.cur.undated, { id, url: URL.createObjectURL(file) }] })
          if (batch.length >= BATCH) flush()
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
    this.set({ done, skipped: this.cur.skipped + skipped, sent, readMs: done ? readTotal / done : 0 })
    this.count()
    this.set({ analysing: false, endedAt: Date.now(), note: [...errors, this.stop ? 'Stopped' : ''].filter(Boolean).join(' · ') })
    report(false)
    this.wake?.release().catch(() => {})
  }

  /** the user typed an approximate month for a photo without EXIF date */
  setManual(id: string, month: string, game: ClientGame) {
    const meta = this.metas.get(id)
    const m = /^(\d{4})-(\d{2})$/.exec(month)
    if (!meta || !m) return
    meta.date = new Date(Number(m[1]), Number(m[2]) - 1, 15, 12).getTime()
    meta.dateSource = 'manual'
    this.set({ undated: this.cur.undated.filter((u) => u.id !== id) })
    this.count()
    this.post(game, [meta])
  }

  /**
   * Send again what the host may not have (messages get lost when a phone sleeps or switches apps): photos it
   * has not acknowledged, and typed dates, since an acknowledgement does not say whether the date arrived.
   */
  resend(game: ClientGame) {
    this.post(
      game,
      [...this.metas.values()].filter((m) => !this.acked.has(m.id) || m.dateSource === 'manual'),
    )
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
        const a = await analyzeFile(file, { faces: ready })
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
        if (!light.thumb) this.set({ analysed: this.cur.analysed + 1 })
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
}
