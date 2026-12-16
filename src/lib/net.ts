import { Peer, type DataConnection } from 'peerjs'
import type { ClientMsg, HostMsg } from './types'
import { isValidClientMsg, isValidHostMsg } from './validate'
import { verifyHost, type Identity } from './identity'

const PREFIX = 'timeline-photo-party-'

/** Free public relays (Google STUN, PeerJS' community TURN). The same defaults PeerJS ships with. */
export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  {
    // UDP first, plus TCP for networks (wifi, hotspots) that drop UDP to port 3478
    urls: ['eu-0', 'us-0'].flatMap((r) => [`turn:${r}.turn.peerjs.com:3478`, `turn:${r}.turn.peerjs.com:3478?transport=tcp`]),
    username: 'peerjs',
    credential: 'peerjsp',
  },
]

/**
 * Parses an extra TURN server given as `host:port` or `user:pass@host:port` (optionally with a
 * `turn:`/`turns:` prefix). Returns null for anything that does not look like one.
 */
export function parseTurn(raw: string | null | undefined): RTCIceServer | null {
  if (!raw) return null
  const m = /^(?:(turns?):)?(?:([^:@/\s]+):([^@/\s]+)@)?([a-z0-9.-]+|\[[0-9a-f:]+\])(?::(\d{1,5}))?$/i.exec(raw.trim())
  if (!m) return null
  const [, scheme = 'turn', user, pass, host, port] = m
  const urls = `${scheme.toLowerCase()}:${host}${port ? `:${port}` : ''}`
  return user ? { urls, username: decodeURIComponent(user), credential: decodeURIComponent(pass) } : { urls }
}

/** Public relays plus an optional own TURN server: `?turn=` in the URL or VITE_TURN_URL at build time. */
export function iceServers(search = location.search): RTCIceServer[] {
  const extra = parseTurn(new URLSearchParams(search).get('turn') ?? (import.meta.env.VITE_TURN_URL as string | undefined))
  return extra ? [...DEFAULT_ICE_SERVERS, extra] : DEFAULT_ICE_SERVERS
}

/**
 * Optional custom signalling server: `?signal=host:port` (or `host:port/path`), used for local tests.
 * Default is PeerJS' free public cloud server. Only used to find each other,
 * photos never pass through it.
 */
export function peerOptions(search = location.search): Record<string, unknown> {
  const raw = new URLSearchParams(search).get('signal')
  const base = { debug: 0, config: { iceServers: iceServers(search), sdpSemantics: 'unified-plan' } }
  if (!raw) return base
  const m = /^([^:/]+)(?::(\d+))?(\/.*)?$/.exec(raw)
  if (!m) return base
  const local = /^(localhost|127\.|192\.168\.|10\.)/.test(m[1])
  return { ...base, host: m[1], port: m[2] ? Number(m[2]) : local ? 80 : 443, path: m[3] ?? '/', secure: !local }
}

/** Join URL for a room (with the room password, so scanning joins right away), preserving a custom signalling / TURN server. */
export function joinLink(code: string, fp?: string, password?: string): string {
  const here = new URLSearchParams(location.search)
  const keep = new URLSearchParams()
  for (const k of ['signal', 'turn']) if (here.get(k)) keep.set(k, here.get(k)!)
  const q = keep.toString()
  return `${location.origin}${location.pathname}${q ? `?${q}` : ''}#/join/${code}${fp ? `/${fp}` : ''}${password ? `?pw=${encodeURIComponent(password)}` : ''}`
}
/** Plain-language meaning of a PeerJS / connection error type, so the UI never shows a bare code. */
export function describeNetError(type: string): string {
  switch (type) {
    case 'peer-unavailable':
      return 'The host room was not found. Check that the host screen is open and the code is right.'
    case 'network':
    case 'socket-error':
    case 'socket-closed':
    case 'server-error':
      return 'Cannot reach the signalling server (0.peerjs.com). A firewall, ad-blocker, VPN or DNS filter may block it.'
    case 'webrtc':
      return 'The browser could not set up a direct connection. A VPN, privacy extension or strict network may block WebRTC.'
    case 'unavailable-id':
      return 'This room is already open in another tab or device.'
    case 'connection-lost':
      return 'The connection to the host dropped. Retrying.'
    case 'data-error':
      return 'The data channel to the host failed. Retrying.'
    default:
      return 'Unexpected network problem.'
  }
}
export const hostPeerId = (code: string) => PREFIX + code.toLowerCase()

export interface Conn {
  id: string
  send(msg: HostMsg): void
  close(): void
  lastSeen: number
}

/** Host side: one Peer whose id is derived from the room code. */
export class HostNet {
  peer!: Peer
  conns = new Map<string, Conn>()
  onMessage: (conn: Conn, msg: ClientMsg) => void = () => {}
  onClose: (conn: Conn) => void = () => {}
  onStatus: (s: 'connecting' | 'ready' | 'error', detail?: string) => void = () => {}
  maxConnections = 80
  /** proves to joining phones that we are the real host (see identity.ts) */
  identity: Identity | null = null
  private code = ''
  private checker: ReturnType<typeof setInterval> | null = null

  open(code: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.onStatus('connecting')
      this.code = code
      if (this.checker) clearInterval(this.checker)
      const peer = new Peer(hostPeerId(code), peerOptions())
      this.peer = peer
      peer.on('open', () => {
        this.onStatus('ready')
        resolve()
      })
      peer.on('error', (e) => {
        this.onStatus('error', e.type)
        // a failed first attempt leaves nothing behind, so the caller can try again with a fresh Peer
        if (!peer.open) {
          peer.destroy()
          if (this.checker) clearInterval(this.checker)
        }
        reject(e)
      })
      peer.on('disconnected', () => {
        // lost the signalling server: existing data channels keep working, new joins need it
        this.onStatus('connecting')
        setTimeout(() => !peer.destroyed && peer.reconnect(), 1500)
      })
      peer.on('connection', (dc) => this.accept(dc))
      this.checker = setInterval(() => this.sweep(), 5000)
    })
  }

  private accept(dc: DataConnection) {
    if (this.conns.size >= this.maxConnections) {
      dc.on('open', () => dc.close())
      return
    }
    const conn: Conn = {
      id: dc.connectionId,
      lastSeen: Date.now(),
      send: (m) => dc.open && dc.send(m),
      close: () => dc.close(),
    }
    dc.on('open', () => {
      this.conns.set(conn.id, conn)
    })
    dc.on('data', (d) => {
      conn.lastSeen = Date.now()
      if (!isValidClientMsg(d)) return
      if (d.t === 'auth') {
        if (this.identity) {
          const id = this.identity
          id.sign(this.code, d.nonce).then((sig) => dc.open && dc.send({ t: 'auth-proof', pub: id.pub, sig } satisfies HostMsg))
        }
        return
      }
      try {
        this.onMessage(conn, d)
      } catch (err) {
        console.warn('bad message from peer', err)
      }
    })
    const gone = () => {
      if (this.conns.delete(conn.id)) this.onClose(conn)
    }
    dc.on('close', gone)
    dc.on('error', gone)
    // a connection that never says hello is dropped, but only after long enough to fill in the join form and take selfies
    setTimeout(() => {
      if (!(conn as Conn & { hello?: boolean }).hello && dc.open) dc.close()
    }, 10 * 60_000)
  }

  markHello(conn: Conn) {
    ;(conn as Conn & { hello?: boolean }).hello = true
  }

  private sweep() {
    const now = Date.now()
    for (const c of this.conns.values()) if (now - c.lastSeen > 120000) c.close()
  }

  /** Send to every open connection, or only those accepted by `filter`. */
  broadcast(msg: HostMsg, filter?: (c: Conn) => boolean) {
    for (const c of this.conns.values()) if (!filter || filter(c)) c.send(msg)
  }

  destroy() {
    if (this.checker) clearInterval(this.checker)
    this.peer?.destroy()
  }
}

export type ClientStatus = 'connecting' | 'open' | 'closed'

/** What ClientGame needs from the network; a fake implements it in tests. */
export interface ClientTransport {
  onMessage: (m: HostMsg) => void
  onStatus: (s: ClientStatus, detail?: string) => void
  /** called on every (re)connection so the caller can send hello */
  onOpen: () => void
  /** called when the host could not prove its identity; we stop for good */
  onFail: (reason: string) => void
  start(): void
  send(msg: ClientMsg): void
  destroy(): void
}

/** Client side: keeps trying to (re)connect to the host until destroyed. */
export class ClientNet implements ClientTransport {
  private peer: Peer | null = null
  private dc: DataConnection | null = null
  private dead = false
  private attempt = 0
  private ping: ReturnType<typeof setInterval> | null = null
  onMessage: (m: HostMsg) => void = () => {}
  onStatus: (s: ClientStatus, detail?: string) => void = () => {}
  /** called on every (re)connection so the caller can send hello */
  onOpen: () => void = () => {}

  /** called when the host could not prove its identity; we stop for good */
  onFail: (reason: string) => void = () => {}

  /** fingerprint from the join link; when set the host must prove it holds the matching key */
  constructor(
    private code: string,
    private fp?: string,
  ) {}

  start() {
    this.connect()
    this.ping = setInterval(() => this.send({ t: 'ping' }), 8000)
    document.addEventListener('visibilitychange', this.wake)
    window.addEventListener('online', this.wake)
  }

  private wake = () => {
    if (document.visibilityState === 'visible' && !this.dead && !(this.dc && this.dc.open)) {
      this.attempt = 0
      this.connect()
    }
  }

  private connect() {
    if (this.dead) return
    this.onStatus('connecting')
    const run = (peer: Peer) => {
      const dc = peer.connect(hostPeerId(this.code), { reliable: true })
      this.dc = dc
      let verified = !this.fp
      const nonce = crypto.getRandomValues(new Uint8Array(16)).buffer as ArrayBuffer
      const ready = () => {
        this.attempt = 0
        this.onStatus('open')
        this.onOpen()
      }
      dc.on('open', () => {
        if (verified) return ready()
        dc.send({ t: 'auth', nonce } satisfies ClientMsg)
        // no valid proof in time: do not trust whoever answers
        setTimeout(() => {
          if (!verified && this.dc === dc && !this.dead) this.fail(dc)
        }, 10000)
      })
      dc.on('data', async (d) => {
        if (!isValidHostMsg(d)) return
        const m = d
        if (verified) return this.onMessage(m)
        if (m.t !== 'auth-proof') return
        if (await verifyHost(this.code, this.fp!, nonce, m.pub, m.sig)) {
          if (verified || this.dc !== dc) return
          verified = true
          ready()
        } else this.fail(dc)
      })
      const lost = (detail: string) => () => {
        if (this.dc === dc) {
          this.dc = null
          this.retry(detail)
        }
      }
      dc.on('close', lost('connection-lost'))
      dc.on('error', lost('data-error'))
    }
    if (!this.peer || this.peer.destroyed) {
      const peer = new Peer(peerOptions())
      this.peer = peer
      peer.on('open', () => run(peer))
      peer.on('error', (e) => {
        // peer-unavailable = host not (yet) there
        this.peer?.destroy()
        this.peer = null
        this.retry(e.type)
      })
      peer.on('disconnected', () => !peer.destroyed && peer.reconnect())
    } else if (this.peer.open) run(this.peer)
    else this.peer.once('open', () => run(this.peer!))
  }

  private fail(dc: DataConnection) {
    this.destroy()
    dc.close()
    this.onStatus('closed', 'host-unverified')
    this.onFail('Could not verify this is the real host screen. Scan the QR code on the host screen again.')
  }

  private retry(detail?: string) {
    if (this.dead) return
    this.onStatus('closed', detail)
    const wait = Math.min(1000 * 2 ** Math.min(this.attempt++, 3), 6000)
    setTimeout(() => !this.dead && !(this.dc && this.dc.open) && this.connect(), wait)
  }

  send(msg: ClientMsg) {
    if (this.dc?.open) this.dc.send(msg)
  }

  get open() {
    return !!this.dc?.open
  }

  destroy() {
    this.dead = true
    if (this.ping) clearInterval(this.ping)
    document.removeEventListener('visibilitychange', this.wake)
    window.removeEventListener('online', this.wake)
    this.peer?.destroy()
  }
}
