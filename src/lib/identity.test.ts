import { describe, expect, it } from 'vitest'
import { createIdentity, verifyHost } from './identity'

const nonce = () => crypto.getRandomValues(new Uint8Array(16)).buffer as ArrayBuffer

describe('host identity', () => {
  it('accepts the real host', async () => {
    const id = await createIdentity()
    const n = nonce()
    expect(await verifyHost('ABC234', id.fp, n, id.pub, await id.sign('ABC234', n))).toBe(true)
  })
  it('rejects an impostor with their own key', async () => {
    const real = await createIdentity()
    const fake = await createIdentity()
    const n = nonce()
    expect(await verifyHost('ABC234', real.fp, n, fake.pub, await fake.sign('ABC234', n))).toBe(false)
  })
  it('rejects a replayed signature, a wrong room and the real key with a bad signature', async () => {
    const id = await createIdentity()
    const n = nonce()
    const sig = await id.sign('ABC234', n)
    expect(await verifyHost('ABC234', id.fp, nonce(), id.pub, sig)).toBe(false)
    expect(await verifyHost('ZZZ999', id.fp, n, id.pub, sig)).toBe(false)
    expect(await verifyHost('ABC234', id.fp, n, id.pub, new ArrayBuffer(64))).toBe(false)
  })
})
