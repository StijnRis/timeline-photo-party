import exifr from 'exifr'
import { get, set, createStore } from 'idb-keyval'
import { detectFaces, facesAvailable, topFaceScore } from './faces'

export interface Analysis {
  name: string
  date: number | null
  dateSource: 'exif' | 'file' | null
  hasTime: boolean
  /** where the photo was taken, from EXIF GPS (undefined = not read yet for old cache entries) */
  gps?: { lat: number; lon: number } | null
  hash: string
  sharp: number
  w: number
  h: number
  faces: Float32Array[]
  facesDone: boolean
}

export const IMAGE_RE = /\.(jpe?g|png|webp|avif|gif|bmp)$/i

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

function drawScaled(bitmap: ImageBitmap, w: number, h: number): HTMLCanvasElement {
  const c = makeCanvas(w, h)
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, 0, 0, w, h)
  return c
}

function gray(data: Uint8ClampedArray): Float32Array {
  const g = new Float32Array(data.length / 4)
  for (let i = 0; i < g.length; i++) g[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]
  return g
}

/** 64 bit difference hash as 16 hex chars. */
export function dHash(bitmap: ImageBitmap): string {
  const c = drawScaled(bitmap, 9, 8)
  const g = gray(c.getContext('2d')!.getImageData(0, 0, 9, 8).data)
  let hex = ''
  let nib = 0
  let bits = 0
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      nib = (nib << 1) | (g[y * 9 + x] > g[y * 9 + x + 1] ? 1 : 0)
      if (++bits === 4) {
        hex += nib.toString(16)
        nib = 0
        bits = 0
      }
    }
  return hex
}

/** Variance of the laplacian on a small grayscale copy: a cheap blur score. */
export function sharpness(bitmap: ImageBitmap): number {
  const w = 160
  const h = Math.max(8, Math.round((bitmap.height / bitmap.width) * w))
  const c = drawScaled(bitmap, w, h)
  const g = gray(c.getContext('2d')!.getImageData(0, 0, w, h).data)
  let sum = 0
  let sum2 = 0
  let n = 0
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      const l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w]
      sum += l
      sum2 += l * l
      n++
    }
  const mean = sum / n
  return sum2 / n - mean * mean
}

export async function readGps(file: Blob): Promise<{ lat: number; lon: number } | null> {
  try {
    const g = await exifr.gps(file)
    if (g && Number.isFinite(g.latitude) && Number.isFinite(g.longitude) && !(g.latitude === 0 && g.longitude === 0))
      return { lat: g.latitude, lon: g.longitude }
  } catch {
    /* no gps */
  }
  return null
}

export interface FileMeta {
  /** EXIF capture time, null when the file has none */
  date: number | null
  gps: { lat: number; lon: number } | null
}

/** Date and GPS in one cheap read of the file header (no image decoding). */
export async function readMeta(file: Blob): Promise<FileMeta> {
  try {
    const t = await exifr.parse(file, {
      gps: true,
      pick: ['DateTimeOriginal', 'CreateDate', 'GPSLatitude', 'GPSLongitude', 'GPSLatitudeRef', 'GPSLongitudeRef'],
    })
    const d: Date | undefined = t?.DateTimeOriginal ?? t?.CreateDate
    const date = d instanceof Date && !isNaN(d.getTime()) && d.getFullYear() > 1990 ? d.getTime() : null
    const ok = Number.isFinite(t?.latitude) && Number.isFinite(t?.longitude) && !(t.latitude === 0 && t.longitude === 0)
    return { date, gps: ok ? { lat: t.latitude, lon: t.longitude } : null }
  } catch {
    return { date: null, gps: null }
  }
}

async function decode(file: File, maxSide: number): Promise<ImageBitmap> {
  // resize while decoding: much cheaper than decoding a full 12 MP image
  // imageOrientation is explicit: with resize options some browsers otherwise ignore the EXIF rotation
  const probe = await createImageBitmap(file, { resizeWidth: maxSide, resizeQuality: 'medium', imageOrientation: 'from-image' })
  if (probe.height > maxSide * 1.5) {
    probe.close()
    return createImageBitmap(file, { resizeHeight: maxSide, resizeQuality: 'medium', imageOrientation: 'from-image' })
  }
  return probe
}

async function facesIn(bitmap: ImageBitmap): Promise<Float32Array[]> {
  const s = Math.min(1, 640 / Math.max(bitmap.width, bitmap.height))
  return detectFaces(drawScaled(bitmap, Math.round(bitmap.width * s), Math.round(bitmap.height * s)))
}

/** Face embeddings of one photo: the slow part, so only done for photos that were picked. */
export async function facesOf(file: Blob): Promise<Float32Array[]> {
  const bitmap = await decode(file as File, 960)
  try {
    return await facesIn(bitmap)
  } finally {
    bitmap.close()
  }
}

export interface AnalyzeOptions {
  faces: boolean
  allowFileDate: boolean
}

export async function analyzeFile(file: File, o: AnalyzeOptions): Promise<Analysis> {
  const { date: exifDate, gps } = await readMeta(file)
  let date: number | null = exifDate
  let dateSource: Analysis['dateSource'] = exifDate != null ? 'exif' : null
  let hasTime = exifDate != null
  if (date == null && o.allowFileDate && file.lastModified) {
    date = file.lastModified
    dateSource = 'file'
    hasTime = false
  }
  const bitmap = await decode(file, 960)
  try {
    const facesDone = o.faces && facesAvailable()
    const faces = facesDone ? await facesIn(bitmap) : []
    return {
      name: file.name,
      date,
      dateSource,
      hasTime,
      gps,
      hash: dHash(bitmap),
      sharp: sharpness(bitmap),
      w: bitmap.width,
      h: bitmap.height,
      faces,
      facesDone,
    }
  } finally {
    bitmap.close()
  }
}

function turned(src: HTMLCanvasElement, quarters: number): HTMLCanvasElement {
  if (quarters === 0) return src
  const odd = quarters % 2 === 1
  const c = makeCanvas(odd ? src.height : src.width, odd ? src.width : src.height)
  const ctx = c.getContext('2d')!
  ctx.translate(c.width / 2, c.height / 2)
  ctx.rotate((quarters * Math.PI) / 2)
  ctx.drawImage(src, -src.width / 2, -src.height / 2)
  return c
}

/**
 * Some photos are saved sideways or upside down with no EXIF hint. When no face is found as-is but one is found
 * after a quarter turn, the face model says which way is up. Photos without faces are left alone.
 * Returns the clockwise quarter turns to apply (needs the face models to be loaded already).
 */
async function uprightTurn(bitmap: ImageBitmap): Promise<number> {
  if (!facesAvailable()) return 0
  const s = Math.min(1, 320 / Math.max(bitmap.width, bitmap.height))
  const small = drawScaled(bitmap, Math.round(bitmap.width * s), Math.round(bitmap.height * s))
  if ((await topFaceScore(small)) >= 0.5) return 0
  let best = 0
  let bestScore = 0.7
  for (let q = 1; q <= 3; q++) {
    const sc = await topFaceScore(turned(small, q))
    if (sc > bestScore) {
      best = q
      bestScore = sc
    }
  }
  return best
}

/** Resize + recompress. Re-encoding through a canvas also strips EXIF/GPS metadata. */
export async function resizeToJpeg(file: Blob, maxSide = 1080, quality = 0.7): Promise<Blob> {
  const bitmap = await decode(file as File, maxSide)
  try {
    const c = turned(drawScaled(bitmap, bitmap.width, bitmap.height), await uprightTurn(bitmap))
    return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), 'image/jpeg', quality))
  } finally {
    bitmap.close()
  }
}

export async function selfieEmbeddings(video: HTMLVideoElement, frames = 3): Promise<Float32Array[]> {
  const out: Float32Array[] = []
  for (let i = 0; i < frames; i++) {
    const c = makeCanvas(video.videoWidth || 640, video.videoHeight || 480)
    c.getContext('2d')!.drawImage(video, 0, 0, c.width, c.height)
    const faces = await detectFaces(c, 60)
    // the selfie is of one person: take the largest/first face
    if (faces[0]) out.push(faces[0])
    await new Promise((r) => setTimeout(r, 250))
  }
  return out
}

export async function imageEmbeddings(file: Blob): Promise<Float32Array[]> {
  const bitmap = await decode(file as File, 640)
  try {
    return await detectFaces(drawScaled(bitmap, bitmap.width, bitmap.height), 60)
  } finally {
    bitmap.close()
  }
}

export async function avatarFrom(source: CanvasImageSource, size = 96): Promise<string> {
  const c = makeCanvas(size, size)
  const ctx = c.getContext('2d')!
  const w = (source as HTMLVideoElement).videoWidth || (source as HTMLCanvasElement).width
  const h = (source as HTMLVideoElement).videoHeight || (source as HTMLCanvasElement).height
  const s = Math.min(w, h)
  ctx.drawImage(source, (w - s) / 2, (h - s) / 2, s, s, 0, 0, size, size)
  return c.toDataURL('image/jpeg', 0.7)
}

// ---- index cache for the USB library ---------------------------------------
const store = typeof indexedDB !== 'undefined' ? createStore('tpp-index', 'analysis') : undefined

const key = (f: File) => `${f.name}|${f.size}|${f.lastModified}`

export async function cachedAnalysis(file: File, o: AnalyzeOptions): Promise<Analysis> {
  const k = key(file)
  try {
    const hit = (await get(k, store)) as (Omit<Analysis, 'faces'> & { faces: ArrayBuffer[] }) | undefined
    if (hit && hit.gps === undefined) {
      hit.gps = await readGps(file)
      await set(k, hit, store)
    }
    if (hit && (hit.facesDone || !o.faces || !facesAvailable())) {
      const a: Analysis = { ...hit, faces: hit.faces.map((b) => new Float32Array(b)) }
      // honour the "use file dates" switch even for cached entries
      if (a.date == null && o.allowFileDate) {
        a.date = file.lastModified
        a.dateSource = 'file'
        a.hasTime = false
      }
      return a
    }
  } catch {
    /* cache is best effort */
  }
  const a = await analyzeFile(file, { ...o, allowFileDate: false })
  try {
    await set(k, { ...a, faces: a.faces.map((f) => f.buffer.slice(0)) }, store)
  } catch {
    /* ignore quota errors */
  }
  if (a.date == null && o.allowFileDate) {
    a.date = file.lastModified
    a.dateSource = 'file'
    a.hasTime = false
  }
  return a
}
