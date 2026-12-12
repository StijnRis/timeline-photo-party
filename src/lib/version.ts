/** Build time (ms since epoch) of the running code; vite.config.ts fills it in, the service worker uses the same id. */
export const BUILD: number = __BUILD_TIME__

/** Short version name, e.g. v202612121830 */
export const versionLabel = (build: number) => `v${new Date(build).toISOString().slice(0, 16).replace(/[-T:]/g, '')}`

export const deployedText = (build: number) => `Deployed ${new Date(build).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`

/** "v2026… (Deployed 12 Dec 2026, 18:30)" */
export const versionFull = (build: number) => `${versionLabel(build)} (${deployedText(build)})`
