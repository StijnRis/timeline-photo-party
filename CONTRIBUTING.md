# Contributing

Thanks for helping out! This is a small static Svelte + TypeScript app (Vite), no backend.

## Setup

```bash
npm ci
npm run dev
```

## Before opening a PR

```bash
npm run lint    # ESLint
npm run format  # Prettier (CI runs format:check)
npm run check   # type-check
npm test        # unit tests (game engine, host/phone flow, photo selection, validation, identity)
npm run build
```

CI runs the same steps (with coverage).

## Guidelines

- Keep shared game flow in `src/lib/engine.ts`, rules that differ per game mode in `src/lib/modes/`, and cover changes with tests.
- A new wire message needs an entry in both validator tables in `src/lib/validate.ts` (the compiler enforces it).
- Treat everything a phone sends to the host as untrusted: validate it in `src/lib/validate.ts`.
- Never send original photos, EXIF or GPS data; photos are re-encoded on the phone.
- No new servers, paid services or telemetry. The project must stay free to run, with nothing to host. Photos must stay peer to peer.
- Small, focused commits with descriptive messages; branch from `main`.

## Reporting security issues

Please open a private security advisory on GitHub instead of a public issue.
