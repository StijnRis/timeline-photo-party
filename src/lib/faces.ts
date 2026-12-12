import { cosineSimilarity } from './selection'

type HumanLike = any
let humanPromise: Promise<HumanLike | null> | null = null
let human: HumanLike | null = null

/** Lazily loads the face models. Resolves to null when they cannot run (no WebGL etc.). */
export function loadHuman(onStatus?: (s: string) => void): Promise<HumanLike | null> {
  humanPromise ??= (async () => {
    try {
      onStatus?.('Loading face recognition…')
      const mod = await import('@vladmandic/human')
      const Human = mod.Human ?? (mod as any).default
      const modelBasePath = new URL('models/', document.baseURI).href
      const base = {
        modelBasePath,
        debug: false,
        async: true,
        filter: { enabled: false },
        face: {
          enabled: true,
          detector: { modelPath: 'blazeface.json', maxDetected: 10, minConfidence: 0.5, rotation: false },
          mesh: { enabled: false },
          iris: { enabled: false },
          description: { enabled: true, modelPath: 'faceres.json' },
          emotion: { enabled: false },
          antispoof: { enabled: false },
          liveness: { enabled: false },
          attention: { enabled: false },
        },
        body: { enabled: false },
        hand: { enabled: false },
        object: { enabled: false },
        gesture: { enabled: false },
        segmentation: { enabled: false },
      }
      for (const backend of ['webgl', 'cpu']) {
        try {
          const h = new Human({ ...base, backend } as any)
          onStatus?.('Loading face models (7 MB, only the first time)…')
          await h.load()
          onStatus?.('Warming up…')
          await h.warmup()
          human = h
          return h
        } catch (e) {
          console.warn(`face backend ${backend} failed`, e)
        }
      }
      return null
    } catch (e) {
      console.warn('face model unavailable', e)
      return null
    }
  })()
  return humanPromise
}

export function facesAvailable(): boolean {
  return human != null
}

/** Face embeddings found in the image (faces smaller than minSize px are ignored). */
export async function detectFaces(source: HTMLCanvasElement, minSize = 36): Promise<Float32Array[]> {
  const h = await loadHuman()
  if (!h) return []
  const res = await h.detect(source)
  const found: { area: number; emb: Float32Array }[] = []
  for (const f of res.face ?? []) {
    const w = f.box?.[2] ?? 0
    if (w < minSize || !f.embedding?.length || (f.score ?? 1) < 0.5) continue
    found.push({ area: w * (f.box?.[3] ?? w), emb: Float32Array.from(f.embedding) })
  }
  // biggest face first (the selfie subject)
  return found.sort((a, b) => b.area - a.area).map((x) => x.emb)
}

/** Confidence (0..1) of the most certain face in the image, 0 when none or when the models are not loaded. */
export async function topFaceScore(source: HTMLCanvasElement): Promise<number> {
  if (!human) return 0
  const res = await human.detect(source)
  return Math.max(0, ...(res.face ?? []).map((f: { score?: number }) => f.score ?? 0))
}

/** Similarity 0..1, higher = same person. Uses the model's own metric when loaded. */
export function similarity(a: Float32Array, b: Float32Array): number {
  if (human) return human.match.similarity(Array.from(a), Array.from(b))
  return Math.max(0, cosineSimilarity(a, b))
}

export function averageEmbedding(list: Float32Array[]): Float32Array | null {
  if (!list.length) return null
  const out = new Float32Array(list[0].length)
  for (const e of list) for (let i = 0; i < out.length; i++) out[i] += e[i] / list.length
  return out
}
