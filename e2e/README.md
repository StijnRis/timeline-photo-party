# End-to-end test

Drives real browsers: one host screen, four phones and a spectator, through a whole game (join, selfies from files and from a fake camera, photo
analysis on the phones, folder indexing on the host, smart selection, fetching full photos from phones on demand,
pause/resume, challenges, a phone reloading mid-game, and the "solo player offline at start" regression).

The script starts a throw-away local signalling server (dev dependency `peer`), so it needs no internet for pairing.

```bash
npm i --no-save playwright && npx playwright install chromium   # once
node e2e/run.cjs                                                 # E2E_PHOTOS=25 E2E_LIB=100 by default
```

`fixtures/face.jpg` is the public-domain NASA portrait of astronaut Eileen Collins (as shipped with scikit-image),
used as a real face so the face matching can be checked. Synthetic photos are generated on the fly with EXIF dates.
Screenshots land in `e2e/out/`.
