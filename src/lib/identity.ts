/**
 * Host identity. The PeerJS id of a room (`snapster-<code>`) lives on a shared public
 * signalling server, so anyone who knows the code could register it while the
 * host is briefly offline and pretend to be the host. To prevent that, the host
 * makes a throw-away ECDSA key pair per room. The join link/QR carries the
 * fingerprint of the public key, and phones make the host sign a fresh nonce
 * before they send anything (such as the room password).
 */

const enc = new TextEncoder()
const ALG = { name: 'ECDSA', namedCurve: 'P-256' } as const
const SIG = { name: 'ECDSA', hash: 'SHA-256' } as const

export function b64u(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** First 128 bits of SHA-256 over the raw public key. */
export async function fingerprint(pub: ArrayBuffer): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', pub)
  return b64u(new Uint8Array(h).slice(0, 16))
}

function payload(code: string, nonce: ArrayBuffer): ArrayBuffer {
  const head = enc.encode(`snapster-auth-v1:${code.toUpperCase()}:`)
  const out = new Uint8Array(head.length + nonce.byteLength)
  out.set(head)
  out.set(new Uint8Array(nonce), head.length)
  return out.buffer as ArrayBuffer
}

export interface Identity {
  pub: ArrayBuffer
  fp: string
  /** the (non-extractable) key pair; CryptoKeys can be stored in IndexedDB so a reloaded host keeps its fingerprint */
  pair: CryptoKeyPair
  sign(code: string, nonce: ArrayBuffer): Promise<ArrayBuffer>
}

/** Wraps an existing key pair (fresh or restored from storage). */
export async function identityFromPair(pair: CryptoKeyPair): Promise<Identity> {
  const pub = await crypto.subtle.exportKey('raw', pair.publicKey)
  return {
    pub,
    fp: await fingerprint(pub),
    pair,
    sign: (code, nonce) => crypto.subtle.sign(SIG, pair.privateKey, payload(code, nonce)),
  }
}

export async function createIdentity(): Promise<Identity> {
  return identityFromPair(await crypto.subtle.generateKey(ALG, false, ['sign', 'verify']))
}

/** True only if `pub` matches the expected fingerprint and `sig` signs our nonce. */
export async function verifyHost(code: string, fp: string, nonce: ArrayBuffer, pub: ArrayBuffer, sig: ArrayBuffer): Promise<boolean> {
  try {
    if (!(pub instanceof ArrayBuffer) || !(sig instanceof ArrayBuffer) || pub.byteLength !== 65) return false
    if ((await fingerprint(pub)) !== fp) return false
    const key = await crypto.subtle.importKey('raw', pub, ALG, false, ['verify'])
    return await crypto.subtle.verify(SIG, key, sig, payload(code, nonce))
  } catch {
    return false
  }
}
