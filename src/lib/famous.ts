import type { Photo } from './engine'

/** [file name on Wikimedia Commons, year, title], oldest first. Built by scripts/famous.mjs. */
export type FamousRow = readonly [file: string, year: number, title: string]

export const loadFamous = async (): Promise<FamousRow[]> => (await import('../data/famous.json')).default as unknown as FamousRow[]

const commons = (file: string, width: number) => `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=${width}`

async function download(url: string, what: string): Promise<Blob> {
  const res = await fetch(url, { signal: AbortSignal.timeout(25000) })
  if (!res.ok) throw new Error(`could not load ${what} from Wikimedia Commons (HTTP ${res.status})`)
  return res.blob()
}

/** A famous picture as a card: only the year is known, so it counts as 1 January (shown as just the year). */
export function famousPhoto([file, year, title]: FamousRow): Photo {
  return {
    id: `famous-${file}`,
    date: new Date(year, 0, 1).getTime(),
    hasTime: false,
    ownerId: null,
    faces: [],
    people: [],
    load: () => download(commons(file, 1600), title),
    thumb: () => download(commons(file, 320), title),
  }
}
