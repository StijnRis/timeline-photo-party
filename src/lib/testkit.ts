/** Helpers for tests that run host and phones in one process over an in-memory network. */
import { ClientGame } from './client'
import type { HostGame } from './host'
import { HostNet, type ClientTransport, type Conn } from './net'
import type { ClientMsg, HostMsg, MetaItem } from './types'

// ---- in-memory network: a phone is a ClientGame wired straight into the host's message handler ----

export class FakeHostNet extends HostNet {
  override open() {
    return Promise.resolve()
  }
}

export class Phone implements ClientTransport {
  onMessage: (m: HostMsg) => void = () => {}
  onStatus: ClientTransport['onStatus'] = () => {}
  onOpen = () => {}
  onFail: (r: string) => void = () => {}
  received: HostMsg[] = []
  sent: ClientMsg[] = []
  conn: Conn
  game: ClientGame
  online = false

  constructor(
    private host: HostGame,
    id: string,
    code = host.code,
  ) {
    this.conn = {
      id,
      lastSeen: Date.now(),
      send: (m) => queueMicrotask(() => this.deliver(m)),
      close: () => {},
    }
    this.game = new ClientGame(code, undefined, this)
  }

  private deliver(m: HostMsg) {
    this.received.push(m)
    // the wire clones everything, like a real data channel
    this.onMessage(structuredClone(m))
  }

  start() {
    this.online = true
    this.host.net.conns.set(this.conn.id, this.conn)
    this.onStatus('open')
    this.onOpen()
  }

  send(msg: ClientMsg) {
    this.sent.push(msg)
    this.host.net.onMessage(this.conn, structuredClone(msg))
  }

  destroy() {
    this.online = false
    this.host.net.conns.delete(this.conn.id)
    this.host.net.onClose(this.conn)
  }
}

/** lets queued messages and the host's debounced snapshot sync (30 ms) go through */
export const flush = () => new Promise((r) => setTimeout(r, 45))

export function meta(i: number, owner: number): MetaItem {
  const hash = (i * 2654435761 + owner * 40503).toString(16).padStart(16, 'a').slice(-16)
  return {
    id: `p${owner}-${i}`,
    date: Date.UTC(2015 + i, (i * 3) % 12, 10),
    hasTime: false,
    dateSource: 'exif',
    gps: { lat: 50 + i, lon: 4 + i },
    hash,
    sharp: 200,
    w: 1200,
    h: 900,
    faces: [],
    thumb: new Uint8Array(500).buffer,
  }
}

export function memoryStorage() {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
}

