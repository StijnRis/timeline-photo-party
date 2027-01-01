import { BlobReader, BlobWriter, ZipReader } from '@zip.js/zip.js'

export const isZip = (f: File) => /\.zip$/i.test(f.name)

/** The files inside a zip whose name passes `wanted`. Their size and date stay the same, so a photo keeps its id. */
export async function unzip(zip: File, wanted: (name: string) => boolean): Promise<File[]> {
  const reader = new ZipReader(new BlobReader(zip))
  try {
    const out: File[] = []
    for (const e of await reader.getEntries()) {
      const name = e.filename.split('/').pop()!
      // names starting with a dot are system leftovers, such as the ones macOS adds to its zips
      if (e.directory || name.startsWith('.') || !wanted(name)) continue
      out.push(new File([await e.getData(new BlobWriter())], name, { lastModified: e.lastModDate.getTime() }))
    }
    return out
  } finally {
    await reader.close()
  }
}
