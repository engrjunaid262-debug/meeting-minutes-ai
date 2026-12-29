import { useEffect, useState } from 'preact/hooks'
import * as S from '../core/sync'
import { platform } from '../core/notify'
import { Btn, Card, Do, Input, Note, Tag, localTime, useApp, useLoad } from './lib'

export function SyncCard() {
  const { s, toast, ask } = useApp(), [ok, setOk] = useState<boolean | null>(null), [st, setSt] = useState(S.getState(s.id)), [pw, setPw] = useState(''), [all, setAll] = useState(true), [pick, setPick] = useState<string[]>([]), [aud, setAud] = useState(false)
  useEffect(() => { void (platform() === 'web' ? S.available() : Promise.resolve(false)).then(setOk) }, [])
  const ms = useLoad(() => s.myMeetings()).data ?? [], dev = useLoad(async () => (st?.on ? S.devices(s.id).catch(() => []) : []), [st?.on])
  const run = async () => { const r = await S.syncNow(s); setSt(S.getState(s.id)); toast(`Synchronised. ${r.up} sent, ${r.down} received`) }
  return <Card title="Synchronise between my devices" right={<Tag k={st?.on ? 'blue' : ''}>{st?.on ? 'On' : 'Off'}</Tag>}>
    {!st?.on ? <><p>Off by default, and not needed for anything else. When on, encrypted copies of the meetings you choose are kept on your company's own server. The server cannot read them. This part needs a connection.</p>
      {ok === false ? <Note>{platform() === 'web' ? 'The address this app was opened from does not offer synchronisation. Use an encrypted backup to move your data.' : 'Synchronisation is available in the web app only. Use an encrypted backup to move data to or from this installation.'}</Note> : ok && <div class="stack" style="gap:8px;margin-top:10px"><label class="check"><input type="checkbox" checked={all} onChange={e => setAll(e.currentTarget.checked)} />All my meetings</label>{!all && ms.map(m => <label class="check" key={m.id}><input type="checkbox" checked={pick.includes(m.id)} onChange={e => setPick(e.currentTarget.checked ? [...pick, m.id] : pick.filter(x => x !== m.id))} />{m.info.title}</label>)}<label class="check"><input type="checkbox" checked={aud} onChange={e => setAud(e.currentTarget.checked)} />Include original recordings (large)</label><div class="row"><Input type="password" aria-label="Password" placeholder="Your password" autocomplete="current-password" style="width:auto" value={pw} set={setPw} /><Do kind="primary" disabled={!pw} run={async () => { await S.enable(s, pw, all ? 'all' : pick, aud); setPw(''); setSt(S.getState(s.id)); await run() }}>Turn on</Do></div></div>}</>
      : <><p class="sub">{st.last ? `Last synchronised ${localTime(st.last)}` : 'Not synchronised yet'}. {st.meetings === 'all' ? 'All meetings' : `${st.meetings.length} selected meetings`}, {st.audio ? 'with' : 'without'} recordings.</p><div class="row" style="margin:10px 0"><Do kind="primary" run={run}>Synchronise now</Do><Do run={async () => { if (await ask({ title: 'Turn off synchronisation?', text: 'This device stops synchronising. The encrypted copy on the server is deleted too. Your data on your devices stays.', ok: 'Turn off', danger: true })) { await S.disable(s, true); setSt(null) } }}>Turn off</Do></div>
        {(dev.data ?? []).map(d => <div class="item" key={d.id}><div class="grow"><div class="t">{d.name}{d.me ? ' (this device)' : ''}</div><div class="d">Last seen {localTime(d.seen)}</div></div>{!d.me && <Do kind="danger" run={async () => { await S.revokeDevice(s.id, d.id); dev.reload() }}>Revoke</Do>}</div>)}</>}
  </Card>
}
void Btn
