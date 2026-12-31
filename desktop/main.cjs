/** Windows shell: shows the same app from its own files, blocks the page from every network connection (the one-time model download is in fetch-models.cjs), and hands reminders to Windows. */
const { app, BrowserWindow, protocol, session, ipcMain, dialog, shell, systemPreferences, Menu } = require('electron')
const path = require('node:path'), fs = require('node:fs'), { Readable } = require('node:stream'), { spawn } = require('node:child_process')
const { fetchPart, fetchArchive, ARCHIVES } = require('./fetch-models.cjs')
const AUMID = 'pk.qadrigroup.meetingminutes'
const ROOT = app.isPackaged ? path.join(process.resourcesPath, 'web') : path.resolve(__dirname, '../dist')
const MODELS = [app.isPackaged ? path.join(process.resourcesPath, 'models') : path.resolve(process.env.MM_MODELS || path.join(__dirname, 'models'))]
// speech models that are unpacked here on the first start, until the app has stored its own checked copy
const CACHE = path.join(app.getPath('userData'), 'model-download')
MODELS.push(CACHE)
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.png': 'image/png', '.jpg': 'image/jpeg', '.ttf': 'font/ttf' }
app.setAppUserModelId(AUMID)
// The browser engine inside must not contact anyone either: no update checks, no dictionaries, no name lookups.
for (const s of ['disable-component-update', 'disable-background-networking', 'disable-domain-reliability', 'no-pings', 'no-proxy-server']) app.commandLine.appendSwitch(s)
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND')
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }])
if (!app.requestSingleInstanceLock()) app.quit()
let win = null
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus() } })

let told = 0
async function serve(req) {
  const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '') || 'index.html'
  const roots = rel.startsWith('models/') && rel !== 'models/manifest.json' ? MODELS.map(m => [m, rel.slice(7)]) : [[ROOT, rel]]
  for (const [root, r] of roots) {
    const f = path.resolve(root, r)
    if (!f.startsWith(root + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) continue
    return new Response(Readable.toWeb(fs.createReadStream(f)), { headers: { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Content-Length': String(fs.statSync(f).size), 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff' } })
  }
  if (rel.startsWith('models/')) try {
    if (await fetchArchive(rel.slice(7), CACHE, req.signal, p => { const t = Date.now(); if (p.unpacking || t - told > 300) { told = t; win?.webContents.send('model-progress', p) } })) return serve(req)
    const b = await fetchPart(rel.slice(7), req.signal)
    if (b) return new Response(b, { headers: { 'Content-Type': 'application/octet-stream', 'Cross-Origin-Resource-Policy': 'same-origin' } })
  } catch (e) { return new Response('Download failed', { status: 502 }) }
  return new Response('Not found', { status: 404 })
}

/** Windows keeps scheduled notifications itself, so they appear with the app closed. The text arrives on standard input, never on the command line. */
const PS = `
$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.Encoding]::UTF8
$d=[Console]::In.ReadToEnd()|ConvertFrom-Json
[void][Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]
[void][Windows.UI.Notifications.ScheduledToastNotification,Windows.UI.Notifications,ContentType=WindowsRuntime]
[void][Windows.Data.Xml.Dom.XmlDocument,Windows.Data.Xml.Dom.XmlDocument,ContentType=WindowsRuntime]
$n=[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($d.aumid)
foreach($t in @($n.GetScheduledToastNotifications())){if($t.Group -eq $d.group){$n.RemoveFromSchedule($t)}}
$c=0
foreach($j in @($d.jobs)){
 $x=New-Object Windows.Data.Xml.Dom.XmlDocument
 $x.LoadXml('<toast scenario="reminder"><visual><binding template="ToastGeneric"><text>'+[Security.SecurityElement]::Escape($j.title)+'</text><text>'+[Security.SecurityElement]::Escape($j.body)+'</text></binding></visual><actions><action content="Dismiss" arguments="dismiss" activationType="system"/></actions></toast>')
 $w=[DateTimeOffset]::FromUnixTimeMilliseconds([long]$j.at)
 if($w -le [DateTimeOffset]::Now.AddSeconds(5)){continue}
 $s=New-Object Windows.UI.Notifications.ScheduledToastNotification -ArgumentList $x,$w
 $s.Group=$d.group;$s.Tag=[string]$j.id
 $n.AddToSchedule($s);$c++
}
Write-Output "$c;$($n.Setting)"
`
let lane = Promise.resolve()
function schedule(group, jobs) {
  if (process.platform !== 'win32') return Promise.resolve({ ok: false, error: 'Reminders with the app closed work on Windows only.' })
  return new Promise(ok => {
    const p = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(PS, 'utf16le').toString('base64')], { windowsHide: true })
    let out = '', err = ''; const t = setTimeout(() => p.kill(), 30000)
    p.stdout.on('data', d => { out += d }); p.stderr.on('data', d => { err += d })
    p.on('error', e => { clearTimeout(t); ok({ ok: false, error: `Windows reminders could not be set: ${e.message}` }) })
    p.on('close', code => {
      clearTimeout(t); const [, setting] = out.trim().split(';')
      if (code !== 0) return ok({ ok: false, error: 'Windows did not accept the reminder schedule. Reminders still appear in this app.' })
      ok(setting && setting !== 'Enabled' ? { ok: false, error: 'Notifications for Meeting Minutes AI are switched off in Windows Settings, System, Notifications.' } : { ok: true })
    })
    p.stdin.on('error', () => {}); p.stdin.end(JSON.stringify({ aumid: AUMID, group, jobs }), 'utf8')
  })
}
/** The app calls this when a model is stored and checked, so that the unpacked copy does not take up space twice. */
ipcMain.handle('model-stored', (e, id) => { if (e.senderFrame?.url.startsWith('app://mm/') && Object.hasOwn(ARCHIVES, id)) fs.rmSync(path.join(CACHE, id), { recursive: true, force: true }) })
/** Second way to record: a small program that talks to Windows sound directly, for microphones that the browser engine cannot open. See mic/mmrec.c. */
const MMREC = app.isPackaged ? path.join(process.resourcesPath, 'mmrec.exe') : path.join(__dirname, 'mic/mmrec.exe')
let mic = null
const micStop = () => { const p = mic; mic = null; if (p) { p.stdin.end(); setTimeout(() => p.kill(), 2000).unref() } }
const mine = e => !!e.senderFrame && e.senderFrame.url.startsWith('app://mm/')
ipcMain.handle('mic-stop', e => { if (mine(e)) micStop() })
ipcMain.handle('mic-open', (e, label) => {
  if (!mine(e) || process.platform !== 'win32') return { ok: false, log: '' }
  micStop()
  return new Promise(ok => {
    const p = mic = spawn(MMREC, [String(label || '').slice(0, 200)], { windowsHide: true }), to = e.sender
    let log = '', open = false, odd = null
    const send = (ch, v) => { if (mic === p && !to.isDestroyed()) to.send(ch, v) }
    const t = setTimeout(() => { if (!open) { log += 'no\ttime\t0\t\n'; p.kill() } }, 45000)
    p.stdin.on('error', () => {})
    p.stderr.on('data', d => {
      log += d; const m = /^ok\t([^\t]*)\t[^\t]*\t(.*)$/m.exec(log)
      if (m && !open) { open = true; clearTimeout(t); ok({ ok: true, api: m[1], device: m[2], log }) }
    })
    p.stdout.on('data', d => { if (odd) d = Buffer.concat([odd, d]); odd = d.length % 2 ? d.subarray(d.length - 1) : null; send('mic-data', new Uint8Array(d.subarray(0, d.length - (d.length % 2)))) })
    p.on('error', x => { log += `no\tstart\t${x.code}\t\n` })
    p.on('close', () => { clearTimeout(t); if (open) send('mic-end', log); else ok({ ok: false, log }); if (mic === p) mic = null })
  })
})
app.on('before-quit', micStop)
/** After a refusal only: the names of the installed antivirus programs, so that the app can show the right steps. They stay on this computer. */
ipcMain.handle('mic-blockers', e => {
  const programs = [process.execPath, MMREC]
  if (!mine(e) || process.platform !== 'win32') return { names: [], programs }
  return new Promise(ok => {
    const p = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct -ErrorAction SilentlyContinue).displayName'], { windowsHide: true })
    let out = ''; const t = setTimeout(() => p.kill(), 12000)
    p.stdout.on('data', d => { out += d }); p.on('error', () => ok({ names: [], programs }))
    p.on('close', () => { clearTimeout(t); ok({ names: [...new Set(out.split(/\r?\n/).map(x => x.trim().slice(0, 80)).filter(x => x && !/defender/i.test(x)))], programs }) })
  })
})
ipcMain.handle('sound-recorder', e => { if (mine(e) && process.platform === 'win32') spawn('explorer.exe', ['shell:AppsFolder\\Microsoft.WindowsSoundRecorder_8wekyb3d8bbwe!App'], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref() })
ipcMain.handle('mic-status', () => (process.platform === 'win32' ? systemPreferences.getMediaAccessStatus('microphone') : 'unknown'))
ipcMain.handle('mic-settings', () => (process.platform === 'win32' ? shell.openExternal('ms-settings:privacy-microphone') : undefined))
ipcMain.handle('schedule', (e, group, jobs) => {
  if (!e.senderFrame || !e.senderFrame.url.startsWith('app://mm/')) return { ok: false }
  const g = String(group).replace(/[^\w-]/g, '').slice(0, 60), list = (Array.isArray(jobs) ? jobs : []).slice(0, 60).map(j => ({ id: Number(j.id) || 0, at: Number(j.at) || 0, title: String(j.title).slice(0, 200), body: String(j.body).slice(0, 500) }))
  const r = lane.then(() => schedule(g, list)); lane = r.catch(() => {}); return r
})

app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  protocol.handle('app', serve)
  const ses = session.defaultSession
  const own = u => /^(app|blob|data|devtools):/.test(u) || u.startsWith('blob:app://')
  ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !own(d.url) }))            // nothing leaves this computer
  const allow = new Set(['media', 'notifications', 'clipboard-sanitized-write', 'persistent-storage', 'screen-wake-lock', 'speaker-selection'])
  ses.setPermissionRequestHandler((wc, p, cb, d) => cb(allow.has(p) && !(p === 'media' && (d.mediaTypes || []).includes('video'))))
  ses.setPermissionCheckHandler((wc, p) => allow.has(p))
  ses.setSpellCheckerEnabled(false)
  win = new BrowserWindow({ width: 1320, height: 860, minWidth: 380, minHeight: 560, backgroundColor: '#f2f5f9', title: 'Meeting Minutes AI', icon: path.join(ROOT, 'icons/icon-512.png'), show: false, webPreferences: { additionalArguments: ['--mm-memory=' + (require('node:os').totalmem() / 1e9).toFixed(1)], preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false } })
  win.once('ready-to-show', () => win.show())
  win.webContents.on('will-prevent-unload', e => { if (dialog.showMessageBoxSync(win, { type: 'warning', buttons: ['Keep working', 'Close anyway'], defaultId: 0, cancelId: 0, title: 'Meeting Minutes AI', message: 'A meeting is being recorded or processed.', detail: 'What has been recorded so far is saved. If you close now, you can continue later.' }) === 1) e.preventDefault() })
  win.webContents.on('did-start-navigation', d => { if (d.isMainFrame && !d.isSameDocument) micStop() })
  win.webContents.on('will-navigate', (e, u) => { if (!u.startsWith('app://mm/')) e.preventDefault() })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.on('closed', () => { win = null })
  void win.loadURL('app://mm/index.html')
})
app.on('window-all-closed', () => app.quit())
