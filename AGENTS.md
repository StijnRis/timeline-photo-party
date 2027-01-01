# Agent instructions

- When a task is done, merge your work directly into `main` (no pull request needed) and push `main`.
- Work test-first (TDD): write a failing test that shows the bug or the missing feature, then make it pass.
- Before merging run `npm run lint`, `npm run check`, `npm test` and `npm run build`.
- Keep things as simple as possible: prefer one general rule over several special cases, and don't add settings or options nobody asked for.
- Never do or define the same thing twice: before writing a helper, constant, rule or check, look for an existing one and reuse it; if you find a duplicate, merge it into one.
- The project must stay **fully free and need nothing hosted**: no backend, no signalling or TURN server of our own, no paid or key-gated services, no accounts. Use only the static site on GitHub Pages and free public services (PeerJS signalling, public STUN/TURN, OpenStreetMap tiles). Do not add scripts or docs for running a server.
- Only the latest version is supported: no backward compatibility with older builds, no legacy fields or migrations. A page refresh must always load the newest deploy (never auto-reload open pages).
- Never hide state from the user: connection status and errors must be visible in the UI in plain language (with the raw error type next to it), on every screen where they can occur.
