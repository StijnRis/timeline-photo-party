import { BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js'
import { get } from 'svelte/store'
import { describe, expect, it } from 'vitest'
import type { ClientGame } from './client'
import { PhoneLibrary } from './phone'

const game = { code: 'TEST', send() {}, ping() {} } as unknown as ClientGame

async function zip(names: string[]) {
  const w = new ZipWriter(new BlobWriter())
  for (const n of names) await w.add(n, new TextReader(n))
  return new File([await w.close()], 'photos.zip', { type: 'application/zip' })
}

describe('a zip of photos (keeps the location Android strips from picked photos)', () => {
  it('adds the photos inside it and ignores the rest', async () => {
    const lib = new PhoneLibrary()
    await lib.addFiles([await zip(['a.jpg', 'Camera/b.JPG', 'notes.txt'])], game)
    expect(get(lib.state).stored).toBe(2)
  })

  it('shows why a zip could not be opened', async () => {
    const lib = new PhoneLibrary()
    await lib.addFiles([new File(['nope'], 'broken.zip')], game)
    expect(get(lib.state).note).toMatch(/Could not open broken\.zip \(.+\)/)
  })
})
