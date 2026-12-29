import { render } from 'preact'
import { App } from './ui/app'
import { Install } from './ui/install'
import './ui/style.css'
declare global { const __APP_VERSION__: string }

async function start() {
  // The service worker keeps the app available offline and adds the headers that allow multi-core processing on plain web hosts.
  if ('serviceWorker' in navigator && location.protocol.startsWith('http') && !import.meta.env.DEV) {
    const had = !!navigator.serviceWorker.controller
    await navigator.serviceWorker.register('sw.js').catch(() => null)
    if (!had && !crossOriginIsolated && !sessionStorage.getItem('sw')) { sessionStorage.setItem('sw', '1'); await Promise.race([navigator.serviceWorker.ready.then(() => new Promise(r => setTimeout(r, 300))), new Promise(r => setTimeout(r, 60000))]); location.reload(); return }
  }
  render(<><Install /><App /></>, document.getElementById('app')!)
}
void start()
