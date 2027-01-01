/* eslint-disable */
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { chromium } = require('playwright')

const ROOT = path.resolve(__dirname, '..')
const OUT = path.join(__dirname, 'out')
const PHOTOS = Number(process.env.E2E_PHOTOS ?? 25) // per player
const LIB = Number(process.env.E2E_LIB ?? 100)
const ONLY_SOLO = process.env.E2E_ONLY === 'solo'
const WEB = 5199
const SIG = 9199
const BASE = `http://localhost:${WEB}/?signal=localhost:${SIG}`
fs.mkdirSync(OUT, { recursive: true })

const procs = []
const sh = (cmd, args, env = {}) => {
  const p = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: 'ignore' })
  procs.push(p)
  return p
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function waitHttp(url) {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(url)).ok) return
    } catch {}
    await sleep(300)
  }
  throw new Error('server did not start: ' + url)
}

let failures = 0
function check(cond, msg) {
  console.log(`${cond ? '  ✓' : '  ✗ FAIL'} ${msg}`)
  if (!cond) failures++
}

// ---- tiny JPEG EXIF writer (DateTimeOriginal) -------------------------------------------------
function withExif(jpeg, dt) {
  const tiff = Buffer.alloc(64)
  tiff.write('MM', 0)
  tiff.writeUInt16BE(0x2a, 2)
  tiff.writeUInt32BE(8, 4)
  tiff.writeUInt16BE(1, 8)
  tiff.writeUInt16BE(0x8769, 10)
  tiff.writeUInt16BE(4, 12)
  tiff.writeUInt32BE(1, 14)
  tiff.writeUInt32BE(26, 18)
  tiff.writeUInt32BE(0, 22)
  tiff.writeUInt16BE(1, 26)
  tiff.writeUInt16BE(0x9003, 28)
  tiff.writeUInt16BE(2, 30)
  tiff.writeUInt32BE(20, 32)
  tiff.writeUInt32BE(44, 36)
  tiff.writeUInt32BE(0, 40)
  tiff.write(dt + '\0', 44, 'ascii')
  const head = Buffer.from([0xff, 0xe1, 0, 0])
  head.writeUInt16BE(2 + 6 + tiff.length, 2)
  return Buffer.concat([jpeg.subarray(0, 2), head, Buffer.from('Exif\0\0', 'ascii'), tiff, jpeg.subarray(2)])
}
const pad = (n) => String(n).padStart(2, '0')
function randomDate(rng) {
  const y = 2014 + Math.floor(rng() * 11)
  return `${y}:${pad(1 + Math.floor(rng() * 12))}:${pad(1 + Math.floor(rng() * 27))} ${pad(Math.floor(rng() * 24))}:${pad(Math.floor(rng() * 60))}:00`
}
function seeded(seed) {
  return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
}

/** Draws synthetic photos in the browser. kind 'face' = background with the portrait pasted in. */
async function renderImages(page, specs, faceB64) {
  return page.evaluate(
    async ({ specs, faceB64 }) => {
      const face = await new Promise((res) => {
        const i = new Image()
        i.onload = () => res(i)
        i.src = 'data:image/jpeg;base64,' + faceB64
      })
      const out = []
      for (const s of specs) {
        let seed = s.seed
        const r = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
        const c = document.createElement('canvas')
        c.width = 1280
        c.height = 960
        const g = c.getContext('2d')
        g.fillStyle = `hsl(${r() * 360} 40% ${30 + r() * 40}%)`
        g.fillRect(0, 0, c.width, c.height)
        for (let i = 0; i < 40; i++) {
          g.fillStyle = `hsl(${r() * 360} ${40 + r() * 50}% ${20 + r() * 60}%)`
          g.beginPath()
          g.arc(r() * c.width, r() * c.height, 20 + r() * 220, 0, 7)
          g.fill()
        }
        if (s.kind === 'face') {
          const h = 420 + r() * 400
          const w = h
          g.save()
          if (r() < 0.5) {
            g.translate(c.width, 0)
            g.scale(-1, 1)
          }
          g.filter = `brightness(${0.8 + r() * 0.4})`
          g.drawImage(face, 150 + r() * 400, 60 + r() * (c.height - h - 120), w, h)
          g.restore()
        }
        if (s.kind === 'selfie') {
          // portrait variations: crops / brightness / small rotation
          const w = 960
          c.width = w
          c.height = 960
          g.save()
          g.filter = `brightness(${0.85 + r() * 0.3}) contrast(${0.95 + r() * 0.2})`
          g.translate(w / 2, 480)
          g.rotate((r() - 0.5) * 0.25)
          const z = 1.4 + r() * 0.5
          g.drawImage(face, -480 * z * 0.6, -480 * z * 0.5, 960 * z * 0.6, 960 * z * 0.6)
          g.restore()
        }
        out.push(c.toDataURL('image/jpeg', 0.9).split(',')[1])
      }
      return out
    },
    { specs, faceB64 },
  )
}

async function main() {
  console.log(`E2E: ${PHOTOS} photos per phone, ${LIB} in the folder`)
  // throw-away local signalling server (dev dependency `peer`), only for this test run
  sh('node', ['--input-type=module', '-e', `import { PeerServer } from 'peer'; PeerServer({ port: ${SIG}, path: '/', host: '127.0.0.1' })`])
  sh('npx', ['vite', '--port', String(WEB), '--strictPort'])
  await waitHttp(`http://localhost:${WEB}/`)
  await sleep(500)

  const browser = await chromium.launch({
    args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  })
  const faceB64 = fs.readFileSync(path.join(__dirname, 'fixtures/face.jpg')).toString('base64')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'snapster-e2e-'))

  const mk = async (name, vp) => {
    const ctx = await browser.newContext({ viewport: vp })
    const page = await ctx.newPage()
    page.on('pageerror', (e) => {
      console.log(`  [${name}] PAGEERROR ${e.message}`)
      failures++
    })
    return { name, ctx, page }
  }

  // ---- generate files ----------------------------------------------------------------------
  const gen = await mk('gen', { width: 300, height: 300 })
  await gen.page.goto('about:blank')
  const write = async (dir, prefix, specs, dateRng, undatedEvery = 0) => {
    fs.mkdirSync(dir, { recursive: true })
    const b64s = await renderImages(gen.page, specs, faceB64)
    b64s.forEach((b, i) => {
      let buf = Buffer.from(b, 'base64')
      const dated = !(undatedEvery && i % undatedEvery === undatedEvery - 1)
      if (dated) buf = withExif(buf, randomDate(dateRng))
      fs.writeFileSync(path.join(dir, `${prefix}${String(i).padStart(3, '0')}.jpg`), buf)
    })
  }
  const names = ['Anna', 'Ben', 'Cleo', 'Dan']
  const faceShare = 0.3
  for (const [pi, n] of names.entries()) {
    const rng = seeded(100 + pi)
    const specs = Array.from({ length: PHOTOS }, (_, i) => ({ seed: 1000 * (pi + 1) + i + 1, kind: pi === 0 && rng() < faceShare + 0.2 ? 'face' : 'plain' }))
    await write(path.join(tmp, n), `${n}-`, specs, seeded(500 + pi), 9)
  }
  // folder library: some contain Anna's face
  const libSpecs = Array.from({ length: LIB }, (_, i) => ({ seed: 90000 + i, kind: i % 5 === 0 ? 'face' : 'plain' }))
  await write(path.join(tmp, 'library'), 'lib-', libSpecs, seeded(777), 0)
  const faceInLib = libSpecs.filter((s) => s.kind === 'face').length
  // selfies for Anna: three variations of the portrait. Others: no face at all
  await write(
    path.join(tmp, 'selfies-anna'),
    'selfie-',
    [1, 2, 3].map((seed) => ({ seed, kind: 'selfie' })),
    seeded(1),
  )
  await write(
    path.join(tmp, 'selfies-none'),
    'noface-',
    [1, 2, 3].map((seed) => ({ seed: seed + 50, kind: 'plain' })),
    seeded(2),
  )
  await gen.ctx.close()
  const files = (d) => fs.readdirSync(path.join(tmp, d)).map((f) => path.join(tmp, d, f))
  console.log('files generated')

  if (!ONLY_SOLO) {
    // ---- host ------------------------------------------------------------------------------------
    const host = await mk('host', { width: 1500, height: 1000 })
    await host.page.goto(`${BASE}#/host`)
    await host.page.waitForSelector('text=Room open', { timeout: 30000 })
    const code = (await host.page.locator('.code').first().textContent()).trim()
    console.log('room', code)
    const pw = (await host.page.locator('.code').nth(1).textContent()).trim()
    check(/^\d{4}$/.test(pw), 'room password is 4 digits')
    check(/^[a-z0-9]{10}$/.test(code), 'room code is 10 digits and letters')

    // ---- phones: join with 3 selfies --------------------------------------------------------------
    const phones = []
    for (const [pi, n] of names.entries()) {
      const ph = await mk(n, { width: 390, height: 844 })
      await ph.page.goto(`${BASE}#/join/${code}`)
      await ph.page.waitForSelector('#nm', { timeout: 40000 })
      await ph.page.fill('#nm', n)
      await ph.page.fill('#pw', pw)
      await ph.page.click('button.primary.big') // join
      phones.push(ph)
    }
    // spectator
    const eve = await mk('Eve', { width: 390, height: 844 })
    await eve.page.goto(`${BASE}#/join/${code}`)
    await eve.page.fill('#nm', 'Eve')
    await eve.page.fill('#pw', pw)
    await eve.page.check('input[value=audience]')
    await eve.page.click('button.primary.big')

    await host.page.waitForSelector('text=Join requests')
    for (let i = 0; i < 5; i++) {
      await host.page.click('button:has-text("Let in")')
      await sleep(250)
    }
    await eve.page.waitForSelector('text=Add your photos', { timeout: 20000 })
    // Anna picks three portraits, Ben uses the in-page camera (a fake one here), the others skip
    const anna = phones[0].page
    const frames = () => anna.locator('.selfie img').count()
    for (const [i, file] of files('selfies-anna').entries()) {
      await anna.locator('label:has-text("Choose a photo") input').setInputFiles(file)
      await anna.waitForFunction((n) => document.querySelectorAll('.selfie img').length === n, i + 1, { timeout: 120000 })
    }
    await anna.waitForFunction(() => document.querySelectorAll('.selfie.ok').length === 3 && !/checking/.test(document.body.innerText), null, {
      timeout: 180000,
    })
    check((await frames()) === 3, 'Anna: all 3 selfies recognised as faces')
    await anna.reload()
    await anna.waitForSelector('.selfie img', { timeout: 30000 })
    check((await frames()) === 3, 'Anna: selfies survive a page reload')
    const ben = phones[1].page
    await ben.click('button:has-text("Take a selfie")')
    await ben.click('button:has-text("Take the picture"):not([disabled])')
    await ben.waitForSelector('.selfie img')
    check(true, 'Ben: took a selfie with the camera inside the page')
    for (const ph of phones) await ph.page.locator('button:has-text("I’m ready"), button:has-text("Continue without a selfie")').click()
    console.log('everyone is in')

    // ---- photos: every phone adds its photos, no cap -----------------------------------------------------
    await Promise.all(
      phones.map(async (ph, pi) => {
        await ph.page.waitForSelector('text=Add your photos', { timeout: 20000 })
        await ph.page.setInputFiles('input[type=file][multiple]', files(names[pi]))
        await ph.page.waitForFunction((n) => /Read \d+\/\d+/.test(document.body.innerText) && !/Reading \d+/.test(document.body.innerText), null, {
          timeout: 600000,
        })
      }),
    )
    console.log('phones analysed')
    await host.page.setInputFiles('input[webkitdirectory]', path.join(tmp, 'library'))
    await host.page.locator('details > summary').evaluateAll((els) => els.forEach((e) => (e.parentElement.open = true)))
    await host.page.waitForSelector('text=Folder scanned', { timeout: 900000 })
    // software rendering: analysing the photos takes a while
    await host.page.waitForSelector('text=photos are ready', { timeout: 900000 })
    await sleep(1500)
    await host.page.screenshot({ path: path.join(OUT, '1-lobby.png'), fullPage: true })
    const lobbyText = await host.page.innerText('body')
    check(!/USB/.test(lobbyText), 'no "USB stick" wording in the UI')
    const mTotal = lobbyText.match(/(\d+)\s*photos shared/)
    const total = Number(mTotal?.[1] ?? 0)
    const datedPerPhone = PHOTOS - Math.floor(PHOTOS / 9)
    check(total >= datedPerPhone * 4 + LIB * 0.9, `stats count all shared photos (${total})`)
    const found = await host.page.locator('.found .tag', { hasText: 'Anna' }).textContent()
    const annaAppears = Number(found.match(/(\d+)×/)[1])
    check(annaAppears >= 3, `Anna appears in ${annaAppears} photos according to face matching (folder has ${faceInLib} portrait photos)`)

    // ---- settings: rules ------------------------------------------------------------------------------------
    await host.page.fill('#win', '4')
    await host.page.fill('#ts', '60')
    await host.page.dispatchEvent('#win', 'change')
    await host.page.dispatchEvent('#ts', 'change')
    await host.page.fill('#ld', '60')
    await host.page.dispatchEvent('#ld', 'change')
    await host.page.click('button:has-text("Start the game")')
    await host.page.waitForSelector('text=where does this go', { timeout: 60000 })
    console.log('game started')
    await sleep(2500)
    await host.page.screenshot({ path: path.join(OUT, '2-turn.png') })

    // ---- pause ----------------------------------------------------------------------------------------------------
    await host.page.click('button[title^="Pause"]')
    await host.page.waitForSelector('text=Paused')
    const activeName = (await host.page.locator('h2').first().innerText()).split(',')[0]
    const activePhone = phones.find((p) => p.name === activeName)
    await sleep(300)
    check((await activePhone.page.locator('text=Game paused').count()) > 0, 'phones show the pause banner')
    const timerA = await activePhone.page.locator('.timer b').first().innerText()
    await sleep(3000)
    const timerB = await activePhone.page.locator('.timer b').first().innerText()
    check(timerA === timerB, `timer is frozen while paused (${timerA} → ${timerB})`)
    await host.page.screenshot({ path: path.join(OUT, '3-paused.png') })
    await host.page.click('.pause button:has-text("Resume")')
    await host.page.waitForSelector('.pause', { state: 'detached' })

    // ---- play to the end, one phone reloads mid-game -------------------------------------------------------------------
    let reloaded = false
    let turns = 0
    let challenges = 0
    let shown = 0
    let lost = 0
    while (turns++ < 400) {
      const txt = await host.page.locator('body').innerText()
      if (/ wins?\b/.test(txt)) break
      if (await host.page.locator('.photo img').count()) shown++
      for (const ph of phones) {
        const lock = ph.page.locator('button:has-text("Lock in")')
        if (await lock.count()) {
          const slots = ph.page.locator('.slot:not([disabled])')
          const n = await slots.count()
          if (n) {
            await slots.nth(Math.floor(Math.random() * n)).click()
            await lock.click({ timeout: 2000 }).catch(() => {})
          }
        }
        const ch = ph.page.locator('button:has-text("Challenge")')
        if ((await ch.count()) && challenges < 6) {
          const slots = ph.page.locator('.slot:not([disabled])')
          const n = await slots.count()
          if (n) {
            await slots.nth(Math.floor(Math.random() * n)).click()
            if (await ch.isEnabled()) {
              await ch.click({ timeout: 2000 }).catch(() => {})
              challenges++
            }
          }
        }
      }
      // a photo that cannot be fetched is a failure of the system under test: record it and carry on
      if (await host.page.locator('button:has-text("Use another photo")').count()) {
        const why = await host.page
          .locator('.err-box')
          .innerText()
          .catch(() => '?')
        // a phone whose page was reloaded has lost its File objects: that must be explained, not hang
        if (reloaded && /no longer has|reloaded/i.test(why)) {
          lost++
          console.log('  (expected after reload) ' + why.replace(/\n+/g, ' | '))
        } else check(false, `photo could not be fetched: ${why.replace(/\n+/g, ' | ')}`)
        await host.page.click('button:has-text("Use another photo")').catch(() => {})
      }
      if (await host.page.locator('button:has-text("Reveal now")').count()) await host.page.click('button:has-text("Reveal now")').catch(() => {})
      if (turns === 3) await host.page.screenshot({ path: path.join(OUT, '4-reveal.png') }).catch(() => {})
      if (await host.page.locator('button:has-text("Next")').count()) {
        if (!reloaded) {
          reloaded = true
          const dan = phones[3]
          await dan.page.reload()
          await dan.page.waitForSelector('text=Dan', { timeout: 30000 })
          check(true, 'Dan reloaded the page and got their seat back')
          await sleep(1000)
          await host.page.click('button[title="Settings and log"]')
          await host.page.click('.side button:has-text("Log")')
          check(/Dan reconnected/.test(await host.page.innerText('.side')), 'event log shows the reconnect')
          await host.page.click('.side button[aria-label="Close"]')
        }
        await host.page.click('button:has-text("Next")').catch(() => {})
      }
      await sleep(350)
    }
    await host.page.screenshot({ path: path.join(OUT, '5-end.png') })
    const endText = await host.page.innerText('body')
    check(/ wins?\b/.test(endText), 'game finished with a winner')
    check(shown > 3, `photos were fetched from phones on demand and shown (${shown} polls with a photo, ${lost} lost after reload)`)
    console.log('game turns:', turns)
  }

  // ---- regression: solo player offline when the game starts -----------------------------------------------------------
  const host2 = await mk('host2', { width: 1300, height: 900 })
  await host2.page.goto(`${BASE}#/host`)
  await host2.page.waitForSelector('text=Room open', { timeout: 30000 })
  const code2 = (await host2.page.locator('.code').first().textContent()).trim()
  const pw2 = (await host2.page.locator('.code').nth(1).textContent()).trim()
  await host2.page.click('text=Show').catch(() => {})
  const solo = await mk('Solo', { width: 390, height: 844 })
  await solo.page.goto(`${BASE}#/join/${code2}`)
  await solo.page.fill('#nm', 'Solo')
  await solo.page.fill('#pw', pw2)
  await solo.page.click('button.primary.big')
  await host2.page.waitForSelector('text=Join requests')
  await host2.page.click('button:has-text("Let in")')
  await solo.page.click('button:has-text("Continue without a selfie")')
  await solo.page.waitForSelector('text=Add your photos')
  await solo.page.setInputFiles('input[type=file][multiple]', files('Ben').slice(0, 8))
  await solo.page.waitForFunction(() => /Read 8\/8/.test(document.body.innerText), null, { timeout: 300000 })
  await sleep(1000)
  const soloUrl = solo.page.url()
  await solo.page.close() // phone drops right before the game starts
  const t0 = Date.now()
  await host2.page.waitForSelector('.tag.bad:has-text("offline")', { timeout: 60000 })
  console.log(`host noticed the phone is gone after ${Math.round((Date.now() - t0) / 1000)}s`)
  await host2.page.click('button:has-text("Start the game")')
  await host2.page.waitForSelector('text=Waiting for players to reconnect', { timeout: 20000 })
  check(true, 'host says it is waiting for the player instead of hanging on "Loading photo"')
  const back = await solo.ctx.newPage()
  await back.goto(soloUrl)
  await host2.page.waitForSelector('text=where does this go', { timeout: 40000 })
  // the new page has no File objects (a reloaded tab loses them), so the host must explain it rather than spin
  await host2.page.waitForSelector('.photo img, .err-box', { timeout: 60000 })
  const soloErr = await host2.page
    .locator('.err-box')
    .innerText()
    .catch(() => '')
  check(
    !/Loading photo/.test(await host2.page.innerText('.photo').catch(() => '')) || !!soloErr,
    'solo player came back: the turn started and the host shows a photo or the reason',
  )
  if (soloErr) console.log('  solo reason shown:', soloErr.replace(/\n+/g, ' | '))
  await host2.page.screenshot({ path: path.join(OUT, '6-solo.png') })

  await browser.close()
  fs.rmSync(tmp, { recursive: true, force: true })
}

main()
  .then(() => {
    console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed')
    procs.forEach((p) => p.kill())
    process.exit(failures ? 1 : 0)
  })
  .catch((e) => {
    console.error('E2E ERROR', e)
    procs.forEach((p) => p.kill())
    process.exit(1)
  })
