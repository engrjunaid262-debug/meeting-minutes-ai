import { useEffect, useState } from 'preact/hooks'
import { platform } from '../core/notify'
import { Btn } from './lib'

/** Installation help: a button on Windows, the Add to Home Screen steps on iPhone. */
export function Install() {
  const [ev, setEv] = useState<any>(null), [hide, setHide] = useState(localStorage.getItem('mm-inst') === '1'), [upd, setUpd] = useState(false)
  const app = platform() !== 'web' || matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone, ios = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1), safari = ios && !/CriOS|FxiOS|EdgiOS|WhatsApp|FBAN|Instagram/.test(navigator.userAgent)
  useEffect(() => { const f = (e: Event) => { e.preventDefault(); setEv(e) }, g = () => setEv(null); addEventListener('beforeinstallprompt', f); addEventListener('appinstalled', g); void navigator.serviceWorker?.getRegistration().then(r => r?.addEventListener('updatefound', () => { const w = r.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) setUpd(true) }) })); return () => { removeEventListener('beforeinstallprompt', f); removeEventListener('appinstalled', g) } }, [])
  if (upd) return <div class="inst"><span>A new version is ready. It is used the next time you open the app.</span><Btn onClick={() => setUpd(false)}>OK</Btn></div>
  if (app || hide || (!ios && !ev)) return null
  const no = () => { localStorage.setItem('mm-inst', '1'); setHide(true) }
  return <div class="inst">{ios ? <div><strong>Install on this iPhone</strong>{safari ? <ol><li>Tap the Share button in Safari.</li><li>Choose Add to Home Screen, then Add.</li><li>Open Minutes AI from the Home Screen and create your account there. The Home Screen app keeps its own data, separate from Safari.</li></ol> : <p>Open this link in Safari first: tap the menu and choose Open in Safari. Installation works from Safari.</p>}</div> : <span>Install Meeting Minutes AI as a desktop app. It gets its own window, a Start Menu entry, and works offline.</span>}<div class="row">{ev && <Btn kind="primary" onClick={async () => { ev.prompt(); await ev.userChoice; setEv(null) }}>Install application</Btn>}<Btn onClick={no}>Not now</Btn></div></div>
}
