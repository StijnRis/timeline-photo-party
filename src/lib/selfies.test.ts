import { beforeEach, describe, expect, it, vi } from 'vitest'
import { get } from 'svelte/store'
import { Selfies, usable } from './selfies'
import { detectFaces, loadHuman } from './faces'

vi.mock('./analyze', () => ({
  drawScaled: (photo: { name: string }) => ({ width: 100, height: 100, toDataURL: () => `data:${photo.name}` }),
  avatarFrom: async () => 'data:avatar',
}))
vi.mock('./faces', () => ({ loadHuman: vi.fn(), detectFaces: vi.fn() }))

const photo = (name: string) => ({ name, width: 100, height: 100 }) as unknown as HTMLCanvasElement

describe('selfies', () => {
  beforeEach(() => {
    const store = new Map<string, string>()
    vi.stubGlobal('sessionStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) })
    vi.mocked(loadHuman).mockResolvedValue({})
    vi.mocked(detectFaces).mockResolvedValue([new Float32Array([0.5, 0.25])])
  })

  it('survives a page reload', async () => {
    await new Selfies('room').add(0, photo('a'))
    const again = new Selfies('room')
    expect(get(again.list)[0]?.state).toBe('ok')
    expect(again.embeddings().map((b) => [...new Float32Array(b)])).toEqual([[0.5, 0.25]])
    expect(again.avatar()).toBe('data:avatar')
    expect(get(new Selfies('other').list)[0]).toBeNull()
  })

  it('does not count a picture without a face', async () => {
    vi.mocked(detectFaces).mockResolvedValue([])
    const s = new Selfies('room')
    await s.add(0, photo('wall'))
    expect(usable(get(s.list)[0])).toBe(false)
    expect(s.embeddings()).toEqual([])
  })

  it('keeps the picture when the face model cannot run, and says why', async () => {
    vi.mocked(loadHuman).mockResolvedValue(null)
    const s = new Selfies('room')
    await s.add(0, photo('a'))
    const selfie = get(s.list)[0]
    expect(usable(selfie)).toBe(true)
    expect(selfie?.error).toBe('face_model_unavailable')
  })

  it('ignores the answer about a picture that was retaken meanwhile', async () => {
    let finish: (f: Float32Array[]) => void = () => {}
    vi.mocked(detectFaces).mockImplementationOnce(() => new Promise((r) => (finish = r)))
    const s = new Selfies('room')
    const first = s.add(0, photo('old'))
    await vi.waitFor(() => expect(detectFaces).toHaveBeenCalled())
    await s.add(0, photo('new'))
    finish([])
    await first
    expect(get(s.list)[0]).toMatchObject({ url: 'data:new', state: 'ok' })
  })
})
