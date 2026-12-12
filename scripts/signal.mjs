// Tiny self-hosted signalling server (for development or private parties):
//   npm run signal   then open the app with ?signal=localhost:9000
import { PeerServer } from 'peer'
const port = Number(process.env.PORT ?? 9000)
PeerServer({ port, path: '/', host: process.env.HOST ?? '0.0.0.0', allow_discovery: false }, () => console.log(`signalling server on :${port}`))
