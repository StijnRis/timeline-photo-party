import type { Analysis } from './analyze'
import { analyzeFile, resizeToJpeg } from './analyze'
import { loadHuman, similarity } from './faces'
import { matchPeople, selectPhotos, type Candidate } from './selection'

export interface PhoneItem {
  id: string
  file: File
  a: Analysis
  /** manual date (ms) when EXIF is missing */
  manual: number | null
  url: string
  selected: boolean
}

export const photoId = (f: File) => `${f.size.toString(36)}${f.lastModified.toString(36)}`

/**
 * Analyses picked photos on the phone and picks a varied subset with smart selection.
 * Nothing leaves the device here.
 */
export async function analyzePicked(
  files: File[],
  opts: { count: number; selfie: Float32Array[]; onProgress: (done: number, total: number) => void },
): Promise<{ items: PhoneItem[]; undated: PhoneItem[]; skipped: number; faces: boolean }> {
  const faces = !!(await loadHuman())
  const items: PhoneItem[] = []
  let skipped = 0
  let done = 0
  for (const file of files) {
    try {
      const a = await analyzeFile(file, { faces, allowFileDate: false })
      items.push({ id: photoId(file), file, a, manual: null, url: '', selected: false })
    } catch {
      skipped++
    }
    opts.onProgress(++done, files.length)
  }
  const dated = items.filter((i) => i.a.date != null)
  const undated = items.filter((i) => i.a.date == null)
  const roster = opts.selfie.length ? [{ id: 'me', embeddings: opts.selfie }] : []
  const byId = new Map(items.map((i) => [i.id, i]))
  const cands: Candidate[] = dated.map((i) => ({
    id: i.id,
    date: i.a.date,
    hash: i.a.hash,
    sharp: i.a.sharp,
    w: i.a.w,
    h: i.a.h,
    people: faces && roster.length ? matchPeople(i.a.faces, roster, similarity, 0.55) : [],
  }))
  const chosen = selectPhotos(cands, { count: opts.count, people: roster.length ? ['me'] : [], minPerPerson: Math.min(3, Math.ceil(opts.count / 3)), minPixels: 100_000 })
  for (const c of chosen) byId.get(c.id)!.selected = true
  for (const i of items) i.url = URL.createObjectURL(i.file)
  return { items: dated, undated, skipped, faces }
}

export async function prepareUpload(item: PhoneItem) {
  const blob = await resizeToJpeg(item.file, 1080, 0.7)
  const date = item.manual ?? (item.a.date as number)
  return {
    id: item.id,
    date,
    hasTime: item.manual == null && item.a.dateSource === 'exif',
    dateSource: (item.manual != null ? 'manual' : (item.a.dateSource ?? 'exif')) as 'exif' | 'manual' | 'file',
    faces: item.a.faces.map((f) => f.buffer.slice(0) as ArrayBuffer),
    data: await blob.arrayBuffer(),
    mime: 'image/jpeg',
  }
}
