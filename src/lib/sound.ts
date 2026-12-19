/** Tiny synthesized sound effects (Web Audio, no asset files). Host screen only. */
const KEY = 'snapster-muted'
let ctx: AudioContext | null = null
let muted = typeof localStorage !== 'undefined' && localStorage.getItem(KEY) === '1'

function ac(): AudioContext | null {
  if (muted || typeof AudioContext === 'undefined') return null
  ctx ??= new AudioContext()
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
  return ctx
}

function note(freq: number, start: number, dur: number, type: OscillatorType = 'triangle', vol = 0.15) {
  const c = ac()
  if (!c) return
  const t = c.currentTime + start
  const o = c.createOscillator()
  const g = c.createGain()
  o.type = type
  o.frequency.setValueAtTime(freq, t)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(vol, t + 0.02)
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  o.connect(g).connect(c.destination)
  o.start(t)
  o.stop(t + dur + 0.05)
}

export type Sfx = 'correct' | 'wrong' | 'lock' | 'win' | 'tick'

const SOUNDS: Record<Sfx, () => void> = {
  correct: () => [523, 659, 784].forEach((f, i) => note(f, i * 0.1, 0.25)),
  wrong: () => [220, 165].forEach((f, i) => note(f, i * 0.18, 0.3, 'sawtooth', 0.1)),
  lock: () => note(440, 0, 0.12, 'square', 0.08),
  tick: () => note(880, 0, 0.05, 'square', 0.05),
  win: () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => note(f, i * 0.14, 0.35)),
}

export const play = (s: Sfx) => SOUNDS[s]()
export const isMuted = () => muted
export function setMuted(m: boolean) {
  muted = m
  try {
    localStorage.setItem(KEY, m ? '1' : '0')
  } catch {
    /* storage unavailable: the choice just is not remembered */
  }
}
