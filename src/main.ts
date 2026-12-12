import { mount } from 'svelte'
import './app.css'
import App from './App.svelte'

mount(App, { target: document.getElementById('app')! })

// Offline-capable shell and automatic updates (see src/sw.js). Not in dev: it would cache the dev server.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  // Everybody always runs the latest deploy: look for a new one regularly and reload as soon as it takes over.
  // (Only the newest version is supported, so a tab on an older build must not keep running.)
  const hadController = !!navigator.serviceWorker.controller
  let reloading = false
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !reloading) {
      reloading = true
      location.reload()
    }
  })
  addEventListener('load', () => {
    void navigator.serviceWorker
      .register('./sw.js')
      .then((reg) => {
        const check = () => void reg.update().catch(() => {})
        setInterval(check, 60_000)
        document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check())
      })
      .catch(() => {})
  })
}
