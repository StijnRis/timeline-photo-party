# Contributing

Thanks for helping out! This is a small static Svelte + TypeScript app (Vite), no backend.

## Setup

```bash
npm ci
npm run dev
```

To test with phones without internet, run `npm run signal` and open the app with `?signal=<host>:9000` (see the README).

## Before opening a PR

```bash
npm run check   # type-check
npm test        # unit tests (game engine, photo selection, validation, identity)
npm run build
```

CI runs the same three steps.

## Guidelines

- Keep game rules in `src/lib/engine.ts` and cover changes with tests in `engine.test.ts`.
- Treat everything a phone sends to the host as untrusted: validate it in `src/lib/validate.ts`.
- Never send original photos, EXIF or GPS data; photos are re-encoded on the phone.
- No new servers or telemetry. Photos must stay peer to peer.
- Small, focused commits with descriptive messages; branch from `main`.

## Reporting security issues

Please open a private security advisory on GitHub instead of a public issue.
