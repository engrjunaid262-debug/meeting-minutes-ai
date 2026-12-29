import { createContext, type ComponentChildren, type HTMLAttributes } from 'preact'
import { useCallback, useContext, useEffect, useRef, useState } from 'preact/hooks'
import type { Session, Prefs } from '../core/vault'
import type { ReminderService } from '../core/notify'
import { LANGUAGES, langName, langQuality } from '../engine/languages'

export interface Ctx { s: Session; prefs: Prefs; reloadPrefs(): Promise<void>; rem: ReminderService; tick: number; logout(): Promise<void>; toast(t: string, bad?: boolean): void; ask(q: Ask): Promise<boolean> }
export interface Ask { title: string; text: ComponentChildren; ok: string; danger?: boolean; type?: string }
export const AppCtx = createContext<Ctx>(null as any)
export const useApp = () => useContext(AppCtx)
export const go = (h: string) => { location.hash = h }

/** Loads data and reloads it whenever the workspace changes. */
export function useLoad<T>(f: () => Promise<T>, deps: unknown[] = []): { data: T | null; error: string | null; reload: () => void } {
  const { s } = useApp()
  const [st, set] = useState<{ data: T | null; error: string | null }>({ data: null, error: null })
  const n = useRef(0)
  const run = useCallback(() => { const k = ++n.current; f().then(d => k === n.current && set({ data: d, error: null }), e => k === n.current && set({ data: null, error: e?.message ?? String(e) })) }, deps)
  useEffect(() => { set({ data: null, error: null }); run(); let t: any; const off = s.onChange(() => { clearTimeout(t); t = setTimeout(run, 60) }); return () => { off(); clearTimeout(t); n.current++ } }, [run])
  return { ...st, reload: run }
}

const P: Record<string, string> = {
  home: 'M3 11l9-8 9 8M5 9.5V21h14V9.5M10 21v-6h4v6', mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3', list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  text: 'M4 5h16M4 10h16M4 15h10M4 20h7', notes: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5', mom: 'M8 4H6v17h12V4h-2M8 3h8v4H8zM9 12l2 2 4-4M9 18h6', check: 'M20 6L9 17l-5-5', bell: 'M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7M10 20a2 2 0 0 0 4 0',
  share: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M17 4a4 4 0 0 1 0 7M22 21a7 7 0 0 0-4-6', chip: 'M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4', disk: 'M4 7c0-2 3.6-3 8-3s8 1 8 3-3.6 3-8 3-8-1-8-3zM4 7v10c0 2 3.6 3 8 3s8-1 8-3V7M4 12c0 2 3.6 3 8 3s8-1 8-3',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12l2-1-1-3-2 .3-1.300-1.300.3-2-3-1-1 2h-2l-1-2-3 1 .3 2L6 8.300 4 8l-1 3 2 1v1l-2 1 1 3 2-.3 1.300 1.300-.3 2 3 1 1-2h2l1 2 3-1-.3-2 1.300-1.300 2 .3 1-3-2-1z', user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0', lock: 'M6 11h12v10H6zM8 11V8a4 4 0 0 1 8 0v3', out: 'M10 4H5v16h5M15 8l4 4-4 4M19 12H9',
  plus: 'M12 5v14M5 12h14', x: 'M6 6l12 12M18 6L6 18', up: 'M12 19V5M6 11l6-6 6 6', down: 'M12 5v14M6 13l6 6 6-6', play: 'M7 4l13 8-13 8z', pause: 'M8 5v14M16 5v14', stop: 'M6 6h12v12H6z', search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4', trash: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14', file: 'M6 3h9l4 4v14H6zM14 3v5h5', warn: 'M12 4l9 16H3zM12 10v4M12 17h.01', more: 'M5 12h.01M12 12h.01M19 12h.01', back: 'M15 5l-7 7 7 7', cal: 'M4 6h16v15H4zM4 10h16M8 3v4M16 3v4', edit: 'M4 20h4L19 9l-4-4L4 16z', shield: 'M12 3l8 3v6c0 5-3.500 8-8 9-4.500-1-8-4-8-9V6z', time: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
}
export const Icon = ({ n, s = 20 }: { n: string; s?: number }) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={P[n]} /></svg>

export function Btn({ kind = 'plain', icon, busy, children, ...p }: { kind?: 'primary' | 'plain' | 'danger' | 'quiet' | 'record'; icon?: string; busy?: boolean } & HTMLAttributes<HTMLButtonElement> & { disabled?: boolean; type?: any }) {
  return <button type="button" {...(p as any)} class={`btn ${kind} ${(p.class as string) ?? ''}`} disabled={p.disabled || busy}>{busy ? <span class="spin" /> : icon && <Icon n={icon} s={18} />}{children && <span>{children}</span>}</button>
}
/** A button that shows progress and reports errors by itself. */
export function Do({ run, ...p }: { run: () => Promise<unknown> | void } & Parameters<typeof Btn>[0]) {
  const [b, set] = useState(false); const { toast } = useApp(); const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  return <Btn {...p} busy={b} onClick={async e => { e.stopPropagation(); set(true); try { await run() } catch (x: any) { toast(x?.message ?? String(x), true) } if (alive.current) set(false) }} />
}
export function Field({ label, hint, children, error, wide }: { label: string; hint?: string; children: ComponentChildren; error?: string | null; wide?: boolean }) {
  return <label class={`field ${wide ? 'wide' : ''}`}><span class="lab">{label}</span>{children}{error ? <span class="err">{error}</span> : hint && <span class="hint">{hint}</span>}</label>
}
export const Input = (p: HTMLAttributes<HTMLInputElement> & { value: string | number; set: (v: string) => void; [k: string]: any }) => { const { set, ...r } = p; return <input {...(r as any)} onInput={e => set(e.currentTarget.value)} /> }
export const Card = ({ title, right, children, class: c = '' }: { title?: ComponentChildren; right?: ComponentChildren; children: ComponentChildren; class?: string }) => <section class={`card ${c}`}>{(title || right) && <header><h2>{title}</h2>{right}</header>}{children}</section>
export const Page = ({ title, sub, right, children, back }: { title: ComponentChildren; sub?: ComponentChildren; right?: ComponentChildren; children: ComponentChildren; back?: string }) => <div class="page"><div class="pagehead">{back && <a class="backlink" href={back} aria-label="Back"><Icon n="back" /></a>}<div class="grow"><h1>{title}</h1>{sub && <p class="sub">{sub}</p>}</div>{right && <div class="row">{right}</div>}</div>{children}</div>
export const Empty = ({ children, action }: { children: ComponentChildren; action?: ComponentChildren }) => <div class="empty"><p>{children}</p>{action}</div>
export const Note = ({ kind = 'info', children }: { kind?: 'info' | 'warn' | 'bad' | 'good'; children: ComponentChildren }) => <div class={`note ${kind}`} role={kind === 'bad' ? 'alert' : undefined}><Icon n={kind === 'good' ? 'check' : kind === 'info' ? 'shield' : 'warn'} s={18} /><div>{children}</div></div>
export const Tag = ({ k = '', children }: { k?: string; children: ComponentChildren }) => <span class={`tag ${k}`}>{children}</span>
export const Bar = ({ f }: { f: number }) => <div class="bar" role="progressbar" aria-valuenow={Math.round(f * 100)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${Math.max(0, Math.min(1, f)) * 100}%` }} /></div>
export const Loading = ({ error }: { error?: string | null }) => (error ? <Note kind="bad">{error}</Note> : <div class="empty"><span class="spin big" /></div>)
export const mb = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(n ? 1 : 0, Math.round(n / 1e6))} MB`)

export function LangPicker({ value, set, other, id }: { value: string; set: (v: string) => void; other: string; id: string }) {
  const [q, setQ] = useState<string | null>(null), [i, setI] = useState(0)
  const list = LANGUAGES.filter(l => !q || `${l.name} ${l.native} ${l.code}`.toLowerCase().includes(q.toLowerCase()))
  const pick = (c: string) => { set(c); setQ(null) }
  return <div class="picker">
    <input id={id} role="combobox" aria-expanded={q !== null} aria-controls={id + '-l'} autocomplete="off" value={q ?? langName(value)} placeholder="Search a language" onFocus={() => { setQ(''); setI(0) }} onBlur={() => setTimeout(() => setQ(null), 180)}
      onInput={e => { setQ(e.currentTarget.value); setI(0) }} onKeyDown={e => { if (e.key === 'ArrowDown') { e.preventDefault(); setI(Math.min(list.length - 1, i + 1)) } else if (e.key === 'ArrowUp') { e.preventDefault(); setI(Math.max(0, i - 1)) } else if (e.key === 'Enter') { e.preventDefault(); if (list[i]) { pick(list[i].code); e.currentTarget.blur() } } else if (e.key === 'Escape') e.currentTarget.blur() }} />
    {q !== null && <ul id={id + '-l'} role="listbox">{list.map((l, k) => <li key={l.code} role="option" aria-selected={k === i} class={`${k === i ? 'on' : ''} ${l.code === other ? 'dim' : ''}`} ref={el => { if (k === i) el?.scrollIntoView({ block: 'nearest' }) }} onPointerDown={e => { e.preventDefault(); pick(l.code); (document.getElementById(id) as HTMLElement)?.blur() }}><span>{l.name}</span><small>{l.native}</small></li>)}{!list.length && <li class="dim">Not supported by the installed model</li>}</ul>}
    {langQuality(value) === 1 && <span class="hint warnt">Recognition of {langName(value)} is weak. Check the transcript closely.</span>}
  </div>
}
export const localTime = (t: number) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
