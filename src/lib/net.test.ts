import { describe, expect, it } from 'vitest'
import { DEFAULT_ICE_SERVERS, describeNetError, iceServers, parseTurn, peerOptions } from './net'

describe('TURN configuration', () => {
  it('parses host, host:port and credentials', () => {
    expect(parseTurn('turn.example.com')).toEqual({ urls: 'turn:turn.example.com' })
    expect(parseTurn('turn.example.com:3478')).toEqual({ urls: 'turn:turn.example.com:3478' })
    expect(parseTurn('bob:s3cret@turn.example.com:443')).toEqual({ urls: 'turn:turn.example.com:443', username: 'bob', credential: 's3cret' })
    expect(parseTurn('turns:bob:p%40ss@turn.example.com:5349')).toEqual({ urls: 'turns:turn.example.com:5349', username: 'bob', credential: 'p@ss' })
  })

  it('rejects things that are not a TURN server', () => {
    for (const bad of ['', 'http://x.y', 'a b', 'javascript:alert(1)', 'host:99999999']) expect(parseTurn(bad)).toBeNull()
    expect(parseTurn(null)).toBeNull()
  })

  it('always keeps the free public relays and appends an own server', () => {
    expect(iceServers('')).toEqual(DEFAULT_ICE_SERVERS)
    const list = iceServers('?turn=u:p@turn.example.com:3478')
    expect(list.slice(0, DEFAULT_ICE_SERVERS.length)).toEqual(DEFAULT_ICE_SERVERS)
    expect(list.at(-1)).toMatchObject({ urls: 'turn:turn.example.com:3478', username: 'u' })
  })

  it('points PeerJS at a custom signalling server only when asked', () => {
    expect(peerOptions('')).not.toHaveProperty('host')
    expect(peerOptions('?signal=localhost:9000')).toMatchObject({ host: 'localhost', port: 9000, secure: false })
    expect(peerOptions('?signal=sig.example.com')).toMatchObject({ host: 'sig.example.com', port: 443, secure: true })
  })
})

describe('describeNetError', () => {
  it('explains known types and falls back for unknown ones', () => {
    expect(describeNetError('peer-unavailable')).toMatch(/host room was not found/)
    expect(describeNetError('socket-error')).toMatch(/signalling server/)
    expect(describeNetError('weird')).toMatch(/Unexpected/)
  })
})
