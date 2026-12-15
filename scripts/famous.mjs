// Rebuilds src/data/famous.json: famous paintings and photographs with a year, from Wikidata.
// Run by hand when you want a fresher list: `node scripts/famous.mjs` (takes a while, Wikidata is slow).
// "Famous" = how many Wikipedia languages have an article on it. The pictures themselves are loaded
// from Wikimedia Commons by the host screen during a game, nothing is stored in this repository.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'

const CLASSES = ['Q3305213', 'Q125191'] // painting, photograph
const MAX_LINKS = 400
const MIN_LINKS = 8
const MIN_YEAR = 1300
const OUT = 'src/data/famous.json'
const CACHE = 'node_modules/.cache/famous-raw.json'

const cache = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, 'utf8')) : {}
mkdirSync('node_modules/.cache', { recursive: true })

async function ask(cls, links) {
  const query = `SELECT ?item ?itemLabel ?img ?date ?prec WHERE { VALUES ?sl { ${links.join(' ')} } ?item wikibase:sitelinks ?sl.
    ?item wdt:P31 wd:${cls}; wdt:P18 ?img; p:P571/psv:P571 ?v. ?v wikibase:timeValue ?date; wikibase:timePrecision ?prec.
    SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } }`
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const r = await fetch('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(query), {
        headers: { Accept: 'application/sparql-results+json', 'User-Agent': 'timeline-photo-party-build/0.1' },
        signal: AbortSignal.timeout(110_000),
      })
      if (r.ok) return (await r.json()).results.bindings
    } catch {
      /* try again */
    }
    await new Promise((res) => setTimeout(res, 5000 * attempt))
  }
  return null
}

for (const cls of CLASSES) {
  for (let top = MAX_LINKS; top >= MIN_LINKS; ) {
    const step = top >= 40 ? 10 : 1
    const links = Array.from({ length: step }, (_, i) => top - i).filter((n) => n >= MIN_LINKS)
    const key = `${cls}:${links[0]}-${links[links.length - 1]}`
    if (!cache[key]) {
      const rows = await ask(cls, links)
      if (!rows) {
        console.log(key, 'FAILED, skipped')
        top -= step
        continue
      }
      cache[key] = rows.map((b) => ({ t: b.itemLabel.value, f: b.img.value, d: b.date.value, p: Number(b.prec.value), c: cls }))
      writeFileSync(CACHE, JSON.stringify(cache))
      console.log(key, rows.length)
    }
    top -= step
  }
}

const seen = new Set()
const rows = []
for (const r of Object.values(cache).flat()) {
  const file = decodeURIComponent(r.f.split('/Special:FilePath/')[1] ?? '')
  const year = Number(/^-?\d+/.exec(r.d)?.[0])
  const title = /^Q\d+$/.test(r.t) ? '' : r.t
  if (!file || seen.has(file) || !(year >= MIN_YEAR && year <= new Date().getFullYear()) || !title) continue
  if (!/\.(jpe?g|png|webp)$/i.test(file)) continue
  seen.add(file)
  // upload.wikimedia.org (the only Commons host that allows cross-origin reads) keeps files in folders named after their MD5
  const md5 = createHash('md5').update(file.replaceAll(' ', '_')).digest('hex')
  rows.push([file, year, title, `${md5[0]}/${md5.slice(0, 2)}`])
}
rows.sort((a, b) => a[1] - b[1])
writeFileSync(OUT, JSON.stringify(rows))
console.log(rows.length, 'pictures written to', OUT)
