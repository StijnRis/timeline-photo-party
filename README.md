# 📸 Timeline Photo Party

[![Deploy](https://github.com/StijnRis/timeline-photo-party/actions/workflows/deploy.yml/badge.svg)](https://github.com/StijnRis/timeline-photo-party/actions/workflows/deploy.yml)
[![CI](https://github.com/StijnRis/timeline-photo-party/actions/workflows/ci.yml/badge.svg)](https://github.com/StijnRis/timeline-photo-party/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A party game in the spirit of Hitster, played with your friends' own photos. The big screen shows a photo, and
you place it in the right spot on your personal timeline of dates. Build the longest timeline to win.

Static site, no backend. Hosted on GitHub Pages, phones talk to the host screen directly over WebRTC (via [PeerJS](https://peerjs.com)).

## Screenshots

| Host screen (TV / laptop) | Phone (join screen) |
| --- | --- |
| <img src="docs/screenshot-host.png" alt="Host lobby with QR code and room code" width="640"> | <img src="docs/screenshot-home.png" alt="Phone home screen" width="240"> |

## Roles

| Role | Device | What it does |
| --- | --- | --- |
| **Presenter** | TV / laptop (`#/host`) | Runs the game, shows photos and reveals, loads the photo folder |
| **Player** | phone | Selfie, picks photos, places cards, challenges |
| **Spectator** | phone | Votes on where a photo goes (crowd meter on the TV) and sends emoji reactions |

## Game modes

Chosen in the lobby:

| Mode | How you win a card |
| --- | --- |
| 🗓️ **Timeline** | Place the photo in the right gap of your timeline (with challenges and steals, see below) |
| 📍 **Map** | Like the timeline, but your cards sit on a map. You pin where the new photo was taken; it is right when your pin is **closer to the real spot than every card you already have**. Others can challenge with their own pin and steal the card |
| 📍 **Map versus** | Everybody plays at once: all players pin the map and the **closest pin** wins the card. No personal board, no tokens |

Map modes only use photos with GPS location data in their EXIF. Phones leave out photos without a location when picking, and in a folder library they are skipped. Map tiles come from OpenStreetMap, so the map needs internet access.

## How a game works

1. The presenter opens the site, taps **Host a game** and gets a room code + QR code.
2. Friends scan it, enter a name, take a selfie and pick photos from their camera roll.
3. Each player starts with one anchor photo (date visible). On your turn a photo appears on the TV and you have 30 s to tap the gap on your timeline where it belongs.
4. **Reveal**: right = the card joins your timeline. Wrong = it is discarded.
5. **Challenge / steal**: after someone locks in, others can spend a token to pick a different gap. If the active player was wrong and a challenger was right, the challenger steals the card.
6. First to N cards wins (default 10). A tie goes to a **lightning round**: everyone tied guesses the year, closest wins.

Settings (lobby, grouped into Rules / Photos / Room): which photos you get (**mix**, **never my own**, **always photos I'm in**), cards to win, timers, tokens, starting cards, how close in date a photo may be to cards you already have, number of photos in the game, face-match threshold, password, approval of join requests, spectators on/off. The host can **pause** at any time (button or `P`).

## Photos

Everyone shares as many photos as they like, there is no cap. Only a small amount of data travels up front, the full photo is sent right when it is played.

1. **On the phone**: each photo is analysed locally (EXIF date, sharpness, perceptual hash, faces). The phone sends the host only that *metadata* plus a tiny 256 px preview. Photos with no date get a manual month/year field.
2. **On the presenter**: all metadata (from phones and the folder) goes into smart selection when the game starts: it drops undated, tiny, blurry and near-duplicate photos, spreads the deck over time (so one holiday doesn't dominate), balances between contributors, and makes sure every player's face appears. The deck size is a setting.
3. **During the game**: when a photo is picked for a turn, the presenter asks the owner's phone for it. The phone resizes it to 1080 px / JPEG 0.72 (re-encoding strips EXIF and GPS) and sends it. In map modes the GPS coordinates travel as plain numbers in the metadata, so guesses can be checked; they are revealed on the big screen after each round. The turn timer starts only once the photo has arrived. Phones must stay open (the app keeps the screen awake and reconnects automatically).
4. **Folder**: the presenter can also load a folder with tens of thousands of photos. Picking it only reads date and location from each file header (fast, nothing is decoded). When the game starts, about 3x the deck size is chosen so the photos are spread over time and place (a house and its neighbour are different places, everything beyond ~50 km counts as equally "somewhere else"). Only those are decoded and face-scanned, with progress and random folder photos on screen, and phones show the rules meanwhile. "Start now" uses whatever is ready. Results are cached in IndexedDB so a second run is quick.

The lobby shows statistics: totals, photos per year, per contributor, and how often each player appears in the shared photos.

Photos from WhatsApp/Instagram usually lack a date: pick from the camera roll, enter the date manually (phones), or enable "use the file's modified date" (folder).

## Faces

[Human](https://github.com/vladmandic/human) (BlazeFace detector + FaceRes embedding) runs entirely in the browser. Every player takes **3 selfies** when joining. Each selfie becomes an embedding (a vector of numbers); photos are matched against the players' embeddings. Only embeddings are sent to the presenter (never the selfie image beyond a small avatar), they live in memory and disappear when the tab closes. If the model cannot run on a device the game still works; it falls back to "photos you uploaded" as "yours".

## Privacy and abuse

- Photos go phone → presenter over encrypted WebRTC data channels. Nothing is stored on a server.
- The signalling server (PeerJS cloud by default) only helps devices find each other and sees no photos.
- Room codes are 6 random characters. The host sees every join request and can approve, decline or kick. Optional room password. Players can't join once the game has started (they can still spectate).

## Offline / own signalling server

```bash
npm run signal        # starts a PeerJS signalling server on :9000
```

Then open the app with `?signal=<host>:9000`, e.g. `http://192.168.1.20:5173/?signal=192.168.1.20:9000#/host`. The QR code keeps this parameter. WebRTC on the same Wi-Fi works without internet. On some corporate / guest networks WebRTC may need a TURN server, which is not included.

## When something goes wrong

The presenter never sits silently on a spinner: a photo that cannot be fetched shows the reason (phone offline, page reloaded, timeout) with *Try again* / *Use another photo*, failed photos are skipped automatically up to twice, and the **Log** button lists joins, disconnects and problems. If nobody is online when a turn should start, the screen says it is waiting and carries on the moment someone reconnects.

## Project layout

```
src/components/   Svelte UI (Home, Host*, Play, Controller, Timeline, ...)
src/lib/          engine (game rules), selection, analysis, networking, validation, tests
scripts/          copy-models.mjs (face models), signal.mjs (local PeerJS server)
docs/             README screenshots
```

## Develop

Requires Node.js 22+.


```bash
npm install
npm run dev      # copies the face models to public/models and starts Vite
npm test         # unit tests: engine (incl. 8-player / 1000-photo stress games), selection, stats
node e2e/run.cjs # full browser test with several phones, see e2e/README.md
npm run check    # type-check Svelte + TypeScript
npm run build
```

See [CONTRIBUTING.md](CONTRIBUTING.md). CI (`ci.yml`) runs type-check, tests and build on every PR. Deployed by `.github/workflows/deploy.yml` on every push to `main`.
**One-time setup:** in the repository go to *Settings → Pages → Build and deployment → Source* and choose **GitHub Actions**.

## Known limits

- Presenter should be a Chromium/Firefox/Safari desktop browser. A page reload on the presenter ends the game (phones keep their seat and reconnect automatically, the presenter's state is not persisted).
- HEIC files can't be decoded by desktop browsers; those are skipped (iPhones convert to JPEG when picking from the camera roll).
- Fully offline pairing without any signalling server (scanning WebRTC offers by QR code) is not implemented.

## License

[MIT](LICENSE)
