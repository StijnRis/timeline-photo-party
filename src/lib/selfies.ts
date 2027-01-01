import { get, writable, type Writable } from 'svelte/store'
import { avatarFrom, drawScaled } from './analyze'
import { detectFaces, loadHuman } from './faces'

export const SELFIE_STEPS = ['Look straight at the camera', 'Smile or pull a face', 'Turn your head a little to the side']

export interface Selfie {
  /** preview, also what is checked again if the page reloads before the check ended */
  url: string
  avatar: string
  /** checking: the face model is still busy; unchecked: it cannot run here (`error` says why) */
  state: 'checking' | 'ok' | 'noface' | 'unchecked'
  face: number[] | null
  error?: string
}

/** A selfie counts unless the model looked and found no face. */
export const usable = (s: Selfie | null) => !!s && s.state !== 'noface'

/**
 * The selfies of one phone in one room. Kept in sessionStorage because phones often reload the page
 * while the camera app is open, and checked in the background so nobody waits for the face model.
 */
export class Selfies {
  list: Writable<(Selfie | null)[]>
  /** what the face model is doing right now */
  status = writable('')
  private key: string

  constructor(code: string) {
    this.key = `snapster-selfies-${code}`
    let saved: (Selfie | null)[] | null = null
    try {
      saved = JSON.parse(sessionStorage.getItem(this.key) ?? 'null')
    } catch {
      /* storage unavailable */
    }
    this.list = writable(saved?.length === SELFIE_STEPS.length ? saved : SELFIE_STEPS.map(() => null))
    get(this.list).forEach((s, i) => {
      if (s?.state === 'checking') void this.recheck(i, s)
    })
  }

  private put(slot: number, s: Selfie) {
    this.list.update((l) => l.map((x, i) => (i === slot ? s : x)))
    try {
      sessionStorage.setItem(this.key, JSON.stringify(get(this.list)))
    } catch {
      /* only lost on a reload */
    }
  }

  async add(slot: number, photo: HTMLCanvasElement) {
    const s = Math.min(1, 480 / Math.max(photo.width, photo.height))
    const small = drawScaled(photo, Math.round(photo.width * s), Math.round(photo.height * s))
    const selfie: Selfie = { url: small.toDataURL('image/jpeg', 0.8), avatar: await avatarFrom(small, 96), state: 'checking', face: null }
    this.put(slot, selfie)
    await this.check(slot, selfie, small)
  }

  private async recheck(slot: number, selfie: Selfie) {
    const img = new Image()
    img.src = selfie.url
    await img.decode()
    await this.check(slot, selfie, drawScaled(img, img.width, img.height))
  }

  private async check(slot: number, selfie: Selfie, photo: HTMLCanvasElement) {
    let result: Partial<Selfie>
    try {
      if (!(await loadHuman((m) => this.status.set(m)))) result = { state: 'unchecked', error: 'face_model_unavailable' }
      else {
        const face = (await detectFaces(photo, 60))[0]
        result = face ? { state: 'ok', face: Array.from(face) } : { state: 'noface' }
      }
    } catch (e) {
      result = { state: 'unchecked', error: (e as Error)?.name ?? String(e) }
    }
    this.status.set('')
    // retaken in the meantime: this answer is about the old picture
    if (get(this.list)[slot] === selfie) this.put(slot, { ...selfie, ...result })
  }

  /** what the host gets to recognise this player with */
  embeddings(list = get(this.list)): ArrayBuffer[] {
    return list.flatMap((s) => (s?.face ? [new Float32Array(s.face).buffer as ArrayBuffer] : []))
  }

  /** the picture next to the player's name */
  avatar(list = get(this.list)): string | null {
    return (list.find(usable) ?? list.find((s) => s))?.avatar ?? null
  }
}
