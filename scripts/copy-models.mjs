// Copies only the two face models we use (detector + embedding) into public/models.
import { cpSync, mkdirSync, existsSync } from 'node:fs'
const src = 'node_modules/@vladmandic/human/models'
const dst = 'public/models'
mkdirSync(dst, { recursive: true })
for (const f of ['blazeface.json', 'blazeface.bin', 'faceres.json', 'faceres.bin']) {
  if (!existsSync(`${src}/${f}`)) throw new Error(`missing model ${f}`)
  cpSync(`${src}/${f}`, `${dst}/${f}`)
}
console.log('face models copied to', dst)
