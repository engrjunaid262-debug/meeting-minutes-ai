import { useEffect, useState } from 'preact/hooks'
import * as V from '../core/vault'
import { importBackup } from '../core/backup'
import { available, join } from '../core/sync'
import { platform } from '../core/notify'
import { Bar, Btn, Field, Input, Note } from './lib'

type Mode = 'login' | 'register' | 'recover' | 'restore' | 'join'
export function Login({ done }: { done: (s: V.Session, first?: boolean) => void }) {
  const [mode, setMode] = useState<Mode>('login'), [any, setAny] = useState<boolean | null>(null)
  const [canJoin, setCanJoin] = useState(false)
  useEffect(() => { if (platform() === 'web') void available().then(setCanJoin) }, [])
  const [f, setF] = useState({ user: '', name: '', pw: '', pw2: '', key: '', remember: false })
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), [rk, setRk] = useState<{ key: string; s: V.Session } | null>(null), [saved, setSaved] = useState(false), [prog, setProg] = useState(0), [ok, setOk] = useState('')
  useEffect(() => { V.listUsers().then(u => { setAny(u.length > 0); if (!u.length) setMode('register') }, e => setErr(e.message)) }, [])
  const set = (k: string) => (v: any) => setF(x => ({ ...x, [k]: v }))
  const sw = (m: Mode) => { setMode(m); setErr(''); setOk(''); setF(x => ({ ...x, pw: '', pw2: '', key: '' })) }
  const submit = async (e: Event) => {
    e.preventDefault(); setErr(''); setBusy(true)
    try {
      if (mode === 'login') done(await V.login(f.user, f.pw, f.remember))
      else if (mode === 'join') done(await join(f.user, f.pw))
      else {
        if (f.pw !== f.pw2) throw new Error('The two passwords are not the same.')
        const r = mode === 'register' ? await V.register(f.user, f.name, f.pw) : await V.recover(f.user, f.key, f.pw)
        setRk({ key: r.recoveryKey, s: r.session })
      }
    } catch (x: any) { setErr(x.message) }
    setBusy(false)
  }
  if (rk) return <Shell><h1>Save your recovery key</h1><p>This is the only way back into your workspace if you forget your password. Nobody else can reset it, because nobody else can read your data.</p>
    <output class="reckey" data-test="recovery">{rk.key}</output>
    <div class="row"><Btn onClick={() => navigator.clipboard?.writeText(rk.key)}>Copy</Btn><Btn onClick={() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([`Meeting Minutes AI recovery key\r\nUser: ${rk.s.user.username}\r\nKey: ${rk.key}\r\n\r\nKeep this somewhere safe and private.\r\n`])); a.download = 'Meeting Minutes AI recovery key.txt'; a.click() }}>Save as file</Btn></div>
    <label class="check"><input type="checkbox" checked={saved} onChange={e => setSaved(e.currentTarget.checked)} /> I have stored the key in a safe place</label>
    <Btn kind="primary" class="full" disabled={!saved} onClick={() => done(rk.s, mode === 'register')}>Open my workspace</Btn></Shell>
  const heads: Record<Mode, string> = { login: 'Sign in', register: any ? 'Create an account' : 'Create the first account', recover: 'Reset your password', restore: 'Restore from a backup', join: 'Use my synchronised account' }
  return <Shell><h1>{heads[mode]}</h1>
    {err && <Note kind="bad">{err}</Note>}{ok && <Note kind="good">{ok}</Note>}
    {mode === 'restore' ? <><p>Choose a backup file made on another device. The account and its meetings are added here, still locked with its own password.</p>
      <input type="file" accept=".mmbackup" disabled={busy} onChange={async e => { const file = e.currentTarget.files?.[0]; if (!file) return; setErr(''); setBusy(true); try { const r = await importBackup(file, null, setProg); setAny(true); setMode('login'); setF(x => ({ ...x, user: r.username })); setOk(`Restored. Sign in as ${r.username} with the password used on the other device.`) } catch (x: any) { setErr(x.message) } setBusy(false) }} />{busy && <Bar f={prog} />}</> :
    <form onSubmit={submit}>
      <Field label="User name or email"><Input name="username" autocomplete="username" autocapitalize="none" required value={f.user} set={set('user')} /></Field>
      {mode === 'register' && <Field label="Your name"><Input name="name" autocomplete="name" required value={f.name} set={set('name')} /></Field>}
      {mode === 'recover' && <Field label="Recovery key"><Input name="key" autocomplete="off" required value={f.key} set={set('key')} placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" /></Field>}
      <Field label={mode === 'login' || mode === 'join' ? 'Password' : 'New password'} hint={mode === 'login' || mode === 'join' ? undefined : 'At least 8 characters, with a number or symbol'}><Input name="password" type="password" autocomplete={mode === 'login' || mode === 'join' ? 'current-password' : 'new-password'} required value={f.pw} set={set('pw')} /></Field>
      {mode !== 'login' && mode !== 'join' && <Field label="Confirm password"><Input name="password2" type="password" autocomplete="new-password" required value={f.pw2} set={set('pw2')} /></Field>}
      {mode === 'login' && <label class="check"><input type="checkbox" checked={f.remember} onChange={e => set('remember')(e.currentTarget.checked)} /> Keep me signed in on this device for 7 days</label>}
      <Btn kind="primary" type="submit" class="full" busy={busy}>{mode === 'login' || mode === 'join' ? 'Sign in' : mode === 'register' ? 'Create account' : 'Set new password'}</Btn>
    </form>}
    <nav class="authnav">{mode !== 'login' && any && <button onClick={() => sw('login')}>Back to sign in</button>}{mode === 'login' && <><button onClick={() => sw('register')}>Create an account</button><button onClick={() => sw('recover')}>Forgot password</button></>}{canJoin && mode !== 'join' && <button onClick={() => sw('join')}>Use my synchronised account</button>}{mode !== 'restore' && <button onClick={() => sw('restore')}>Restore a backup</button>}</nav>
  </Shell>
}
const Shell = ({ children }: any) => <div class="auth"><div class="authside"><img src="icons/logo-print.jpg" alt="Qadri Group" /><div><strong>Meeting Minutes AI</strong><p>Records your meeting, understands two languages, and writes the minutes in English. Everything stays on this device.</p></div><small>Developed by Junaid Shahzad</small></div><main class="authmain"><div class="authbox">{children}</div></main></div>
