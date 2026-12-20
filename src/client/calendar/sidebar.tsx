import { useEffect, useState } from 'react'
import type { CalDAVAccountView, CalDAVCredentials, CalDAVSubscription, CalendarRecord, RemoteCalendar } from '../../shared/model.js'
import { discoverCalDAV, explain } from '../requests.js'
import { CALENDAR_PALETTE, calendarColor, nextCalendarColor } from '../../shared/palette.js'

export const dayKey = (d: Date) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-')
export function MiniCalendar({ date, onPick }: { date: Date; onPick: (d: Date) => void }) {
  const [month, setMonth] = useState(new Date(date.getFullYear(),date.getMonth(),1))
  useEffect(() => setMonth(new Date(date.getFullYear(),date.getMonth(),1)), [date.getFullYear(),date.getMonth()])
  const first = (month.getDay()+6)%7
  const days = Array.from({length:42},(_,i)=>new Date(month.getFullYear(),month.getMonth(),i-first+1))
  const start = new Date(date); start.setDate(start.getDate()-(start.getDay()+6)%7); start.setHours(0,0,0,0)
  const end = new Date(start); end.setDate(end.getDate()+7)
  return <section className="mini">
    <div className="mini-heading"><strong>{month.getFullYear()}年 {month.getMonth()+1}月</strong><div className="month-controls">
      <button onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()-1,1))} aria-label="上个月">‹</button><button onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()+1,1))} aria-label="下个月">›</button>
    </div></div>
    <div className="mini-grid">{['一','二','三','四','五','六','日'].map(d=><span className="weekday" key={d}>{d}</span>)}
      {days.map(d=><button key={dayKey(d)} aria-label={dayKey(d)} className={[d.getMonth()!==month.getMonth()?'outside':'',d>=start&&d<end?'in-week':'',dayKey(d)===dayKey(date)?'selected':''].join(' ')} onClick={()=>onPick(d)}>{d.getDate()}</button>)}
    </div>
  </section>
}
type GroupProps = { title: string; records: CalendarRecord[]; accounts?: CalDAVAccountView[]; onEditAccount?: (account: CalDAVAccountView) => void; onToggle: (record: CalendarRecord) => void; onEdit: (record: CalendarRecord) => void; onAdd?: () => void; onRefresh?: (record: CalendarRecord) => void }
export function CalendarGroup({title, records, accounts=[], onEditAccount, onToggle, onEdit, onAdd, onRefresh}: GroupProps) {
  const [expanded,setExpanded]=useState(true)
  const [accountExpanded,setAccountExpanded]=useState<Record<string,boolean>>({})
  const renderRow=(item:CalendarRecord)=><div className="calendar-row" key={item.id}>
    <label><input type="checkbox" checked={item.visible} onChange={()=>onToggle(item)} style={{accentColor:calendarColor(item.color)}}/><span title={item.name}>{item.name}</span></label>
    {item.failed && <button className="icon-button" title="刷新失败，点击重试" aria-label="刷新失败，点击重试" onClick={()=>onRefresh?.(item)}>↻</button>}
    <button className="icon-button calendar-edit" aria-label={'管理 '+item.name} title="管理日历" onClick={()=>onEdit(item)}>···</button>
  </div>
  const grouped=new Set(accounts.flatMap(account=>account.calendarIds))
  return <details className="calendar-group" open={expanded} onToggle={e=>{if(e.target===e.currentTarget)setExpanded(e.currentTarget.open)}}>
    <summary className="section-heading"><span>{title}</span>{onAdd&&<button type="button" className="icon-button" title="新建日历" aria-label="新建日历" onClick={e=>{e.preventDefault();e.stopPropagation();onAdd()}}>＋</button>}</summary>
    <div className="calendar-group-items">
      {records.filter(item=>!grouped.has(item.id)).map(renderRow)}
      {accounts.map(account=><details className="caldav-group" key={account.id} open={accountExpanded[account.id]??true} onToggle={e=>{
        if(e.target!==e.currentTarget)return
        const open=e.currentTarget.open
        setAccountExpanded(old=>old[account.id]===open?old:{...old,[account.id]:open})
      }}>
        <summary title={`${account.name} (${account.server})`}><span>{account.name}</span>{onEditAccount&&<button type="button" className="icon-button calendar-edit caldav-account-edit" aria-label={'管理账户 '+account.name} title="管理账户" onClick={e=>{e.preventDefault();e.stopPropagation();onEditAccount(account)}}>···</button>}</summary>
        <div className="caldav-group-items">{records.filter(item=>account.calendarIds.includes(item.id)).map(renderRow)}</div>
      </details>)}
    </div>
  </details>
}

export type DialogMode = { kind: 'local' | 'subscription'; item?: CalendarRecord }
export function CalendarDialog({mode,defaultColor,usedColors,onClose,onSave,onSubscribe,onPassword,onDelete,onRefresh}: {
  mode:DialogMode;defaultColor:string;usedColors:string[];onClose:()=>void;
  onSave:(name:string,color:string,url:string)=>Promise<boolean>;
  onSubscribe:(action:CalDAVSubscription)=>Promise<boolean>;onPassword:(password:string)=>Promise<boolean>;
  onDelete:()=>Promise<boolean>;onRefresh:()=>Promise<boolean>;
}) {
  const [name,setName]=useState(mode.item?.name ?? ''), [url,setUrl]=useState(''), [color,setColor]=useState(mode.item ? calendarColor(mode.item.color) : defaultColor), [pending,setPending]=useState(false)
  const [protocol,setProtocol]=useState<'ics'|'caldav'>('ics')
  const [accountName,setAccountName]=useState(''), [username,setUsername]=useState(''), [password,setPassword]=useState('')
  const [remote,setRemote]=useState<RemoteCalendar[]|null>(null), [selected,setSelected]=useState<Set<string>>(new Set()), [connectionError,setConnectionError]=useState('')
  const isNewSubscription=mode.kind==='subscription'&&!mode.item
  const isCalDAV=isNewSubscription&&protocol==='caldav'
  const credentials:CalDAVCredentials={serverUrl:url,username,password}
  const choosing=isCalDAV&&remote!==null
  const remoteChoices=remote?.filter(item=>!item.subscribed)??[]
  let serverHostname=url
  try{serverHostname=new URL(url.includes('://')?url:`https://${url}`).hostname}catch{}
  const previewColors=new Map<string,string>()
  const previewUsed=[...usedColors]
  for(const item of remoteChoices){const next=nextCalendarColor(previewUsed);previewUsed.push(next);previewColors.set(item.url,next)}
  function resetConnection(){setRemote(null);setSelected(new Set());setConnectionError('')}
  async function connect(){
    setPending(true);setConnectionError('')
    try{
      const result=await discoverCalDAV(credentials)
      setRemote(result.calendars);setSelected(new Set(result.calendars.filter(item=>!item.subscribed).slice(0,50).map(item=>item.url)))
    }catch(e){setConnectionError(explain(e))}finally{setPending(false)}
  }
  async function perform(operation:()=>Promise<boolean>){setPending(true);try{if(await operation())onClose()}finally{setPending(false)}}
  async function submit(){
    if(isCalDAV){
      if(!remote){await connect();return}
      const calendars=remoteChoices.filter(item=>selected.has(item.url)).map(item=>({url:item.url,color:previewColors.get(item.url)??defaultColor}))
      if(calendars.length)await perform(()=>onSubscribe({type:'caldavSubscribe',...credentials,accountName:accountName.trim()||undefined,calendars}))
      return
    }
    await perform(async()=>{
      if(mode.item?.source==='caldav'&&password&&!(await onPassword(password)))return false
      return onSave(name,color,url)
    })
  }
  return <div className="dialog-backdrop" onClick={()=>!pending&&onClose()}><form className={isCalDAV?'dialog caldav-dialog':'dialog'} onClick={e=>e.stopPropagation()} onSubmit={e=>{e.preventDefault();void submit()}}>
    <div className="dialog-title"><h2>{choosing?'选择日历':mode.item?'管理日历':mode.kind==='local'?'新建日历':'添加订阅'}</h2><button type="button" className="icon-button" onClick={onClose} aria-label="关闭" disabled={pending}>×</button></div>
    {isNewSubscription&&!choosing&&<div className="subscription-types" aria-label="订阅类型"><button type="button" aria-pressed={protocol==='ics'} disabled={pending} onClick={()=>{setProtocol('ics');setUrl('');setPassword('');resetConnection()}}>ICS 链接</button><button type="button" aria-pressed={protocol==='caldav'} disabled={pending} onClick={()=>{setProtocol('caldav');setUrl('');resetConnection()}}>CalDAV 账户</button></div>}
    {isCalDAV?<>{choosing?<>
      <div className="caldav-account"><i className="fa-solid fa-calendar" aria-hidden="true"/><div><strong>{accountName.trim()||`CalDAV · ${username}`}</strong><span>{serverHostname}</span></div><span className="caldav-connected">✓ 已连接</span></div>
      <div className="caldav-list-heading"><span>选择要订阅的日历（只读）</span>{remoteChoices.length>0&&<button type="button" disabled={pending} onClick={()=>setSelected(selected.size===Math.min(50,remoteChoices.length)?new Set():new Set(remoteChoices.slice(0,50).map(item=>item.url)))}>{selected.size===Math.min(50,remoteChoices.length)?'全部取消':'全选'}</button>}</div>
      <div className="caldav-calendar-list" aria-label="可订阅日历">{remote.length===0?<span>没有可订阅的日历</span>:remote.map(item=><label key={item.url}><input type="checkbox" disabled={pending||item.subscribed||(!selected.has(item.url)&&selected.size>=50)} checked={!!item.subscribed||selected.has(item.url)} onChange={()=>setSelected(old=>{const next=new Set(old);if(next.has(item.url))next.delete(item.url);else next.add(item.url);return next})}/>{!item.subscribed&&<i className="caldav-color" style={{background:previewColors.get(item.url)}}/>}<span>{item.name}</span>{item.subscribed&&<small>已订阅</small>}</label>)}</div>
    </>:<>
      <label>显示名称（可选）<input disabled={pending} maxLength={128} value={accountName} onChange={e=>setAccountName(e.target.value)} placeholder="使用默认账户名称" /></label>
      <label>服务器地址<input required disabled={pending} autoFocus value={url} onChange={e=>{setUrl(e.target.value);resetConnection()}} placeholder="https://caldav.example.org" /></label>
      <label>用户名<input required disabled={pending} value={username} autoComplete="username" onChange={e=>{setUsername(e.target.value);resetConnection()}} /></label>
      <label>专用密码<input required disabled={pending} type="password" autoComplete="current-password" value={password} onChange={e=>{setPassword(e.target.value);resetConnection()}} /></label>
      {connectionError&&<div className="caldav-error" role="alert">{connectionError}</div>}
    </>}    </>:<>
      <label>日历名称<input required={mode.kind==='local'||!!mode.item} autoFocus value={name} onChange={e=>setName(e.target.value)} placeholder={mode.kind==='local'?'输入日历名称':'使用来源名称'}/></label>
      {isNewSubscription&&<label>日历 URL<input required value={url} onChange={e=>setUrl(e.target.value)} placeholder="https://example.org/calendar.ics" /></label>}
      {mode.item?.source==='caldav'&&<label>更新账户密码<input type="password" value={password} autoComplete="new-password" onChange={e=>setPassword(e.target.value)} placeholder="留空则保留当前密码" /></label>}
      <fieldset className="color-field"><legend>颜色</legend>
        <div className="calendar-palette">{CALENDAR_PALETTE.map(item=><button key={item.color} type="button" className="color-swatch" style={{backgroundColor:item.color}} aria-label={item.name} title={item.name} aria-pressed={color===item.color} onClick={()=>setColor(item.color)}/>)}
        <label className="custom-color" title="自定义颜色"><span>自定义</span><input type="color" aria-label="自定义颜色" value={color} onChange={e=>setColor(e.target.value)}/></label>
        </div>
      </fieldset>
    </>}
    <div className="dialog-actions">{choosing&&<button type="button" className="caldav-back" disabled={pending} onClick={resetConnection}>‹ 返回</button>}{mode.item&&<button type="button" className="danger" disabled={pending} onClick={()=>{if(window.confirm('移除此日历及其日程？'))void perform(onDelete)}}>删除</button>}{mode.item?.kind==='subscription'&&<button type="button" disabled={pending} onClick={()=>void perform(onRefresh)}>刷新</button>}<button type="button" onClick={onClose} disabled={pending}>取消</button><button type="submit" className="primary" disabled={pending||(isCalDAV&&remote!==null&&!selected.size)}>{pending?'处理中…':isCalDAV?(remote?(selected.size?`添加 ${selected.size} 个日历`:'添加日历'):'连接'):'保存'}</button></div>
  </form></div>
}

export function CalDAVAccountDialog({account,onClose,onSave}: {account:CalDAVAccountView;onClose:()=>void;onSave:(name:string)=>Promise<boolean>}) {
  const [name,setName]=useState(account.accountName??'')
  const [pending,setPending]=useState(false)
  async function submit(){setPending(true);try{if(await onSave(name.trim()))onClose()}finally{setPending(false)}}
  return <div className="dialog-backdrop" onClick={()=>!pending&&onClose()}><form className="dialog" onClick={e=>e.stopPropagation()} onSubmit={e=>{e.preventDefault();void submit()}}>
    <div className="dialog-title"><h2>管理账户</h2><button type="button" className="icon-button" aria-label="关闭" disabled={pending} onClick={onClose}>×</button></div>
    <label>显示名称（可选）<input autoFocus disabled={pending} maxLength={128} value={name} onChange={e=>setName(e.target.value)} placeholder="使用默认账户名称" /></label>
    <div className="dialog-actions"><button type="button" onClick={onClose} disabled={pending}>取消</button><button type="submit" className="primary" disabled={pending}>{pending?'处理中…':'保存'}</button></div>
  </form></div>
}
