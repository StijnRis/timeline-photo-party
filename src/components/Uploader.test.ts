import { render } from 'svelte/server'
import { writable } from 'svelte/store'
import { afterEach, expect, it, vi } from 'vitest'
import Uploader from './Uploader.svelte'

afterEach(() => vi.unstubAllGlobals())

it('on Android opens the normal gallery picker, says what it cannot do and offers a zip', () => {
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Android 16; Mobile) Firefox/150.0' })
  const state = writable({ stored: 0, undated: [], done: 0, total: 0, note: '', analysing: false, startedAt: 0, endedAt: 0 })
  const { body } = render(Uploader, { props: { game: { ui: writable({ online: true }) }, lib: { state } } as never })
  const accepts = [...body.matchAll(/accept="([^"]*)"/g)].map((m) => m[1])
  expect(accepts).toEqual(['image/*', '.zip'])
  expect(body.replace(/\s+/g, ' ')).toContain('cannot be used in map games')
})
