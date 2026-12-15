import type { Photo } from './engine'

/** [file name on Wikimedia Commons, year, title, folder of the file], oldest first. Built by scripts/famous.mjs. */
export type FamousRow = readonly [file: string, year: number, title: string, dir: string]

export const loadFamous = async (): Promise<FamousRow[]> => (await import('../data/famous.json')).default as unknown as FamousRow[]

const BASE = 'https://upload.wikimedia.org/wikipedia/commons'

/** A picture scaled to `width` (a standard Commons size), or the original when it is smaller than that. */
async function download([file, , title, dir]: FamousRow, width: number): Promise<Blob> {
  const name = encodeURIComponent(file.replaceAll(' ', '_'))
  for (const url of [`${BASE}/thumb/${dir}/${name}/${width}px-${name}`, `${BASE}/${dir}/${name}`]) {
    const res = await fetch(url, { signal: AbortSignal.timeout(25000) }).catch(() => null)
    if (res?.ok) return res.blob()
  }
  throw new Error(`could not load ${title} from Wikimedia Commons`)
}

/** A famous picture as a card: only the year is known, so it counts as 1 January (shown as just the year). */
export function famousPhoto(row: FamousRow): Photo {
  const [file, year] = row
  return {
    id: `famous-${file}`,
    date: new Date(year, 0, 1).getTime(),
    hasTime: false,
    ownerId: null,
    faces: [],
    people: [],
    load: () => download(row, 1280),
    thumb: () => download(row, 330),
  }
}
