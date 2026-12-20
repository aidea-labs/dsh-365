import { useEffect, useState } from 'react'
import type { CalendarRecord } from '../../shared/model.js'
import { CALENDAR_PALETTE, calendarColor } from '../../shared/palette.js'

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
type GroupProps = { title: string; records: CalendarRecord[]; onToggle: (record: CalendarRecord) => void; onEdit: (record: CalendarRecord) => void; onAdd?: () => void; onRefresh?: (record: CalendarRecord) => void }
export function CalendarGroup({title, records, onToggle, onEdit, onAdd, onRefresh}: GroupProps) {
  return <section className="calendar-group"><div className="section-heading"><span>{title}</span>{onAdd && <button className="icon-button" title="新建日历" aria-label="新建日历" onClick={onAdd}>＋</button>}</div>
    {records.map(item=><div className="calendar-row" key={item.id}>
      <label><input type="checkbox" checked={item.visible} onChange={()=>onToggle(item)} style={{accentColor:calendarColor(item.color)}}/><span>{item.name}</span></label>
      {item.failed && <button className="icon-button" title="刷新失败，点击重试" aria-label="刷新失败，点击重试" onClick={()=>onRefresh?.(item)}>↻</button>}
      <button className="icon-button calendar-edit" aria-label={'管理 '+item.name} title="管理日历" onClick={()=>onEdit(item)}>···</button>
    </div>)}
  </section>
}

export type DialogMode = { kind: 'local' | 'subscription'; item?: CalendarRecord }
export function CalendarDialog({mode,defaultColor,onClose,onSave,onDelete,onRefresh}: {mode:DialogMode;defaultColor:string;onClose:()=>void;onSave:(name:string,color:string,url:string)=>Promise<boolean>;onDelete:()=>Promise<boolean>;onRefresh:()=>Promise<boolean>}) {
  const [name,setName]=useState(mode.item?.name ?? ''), [url,setUrl]=useState(''), [color,setColor]=useState(mode.item ? calendarColor(mode.item.color) : defaultColor), [pending,setPending]=useState(false)
  async function perform(operation:()=>Promise<boolean>){setPending(true);try{if(await operation())onClose()}finally{setPending(false)}}
  return <div className="dialog-backdrop" onClick={()=>!pending&&onClose()}><form className="dialog" onClick={e=>e.stopPropagation()} onSubmit={e=>{e.preventDefault();void perform(()=>onSave(name,color,url))}}>
    <div className="dialog-title"><h2>{mode.item?'管理日历':mode.kind==='local'?'新建日历':'订阅日历'}</h2><button type="button" className="icon-button" onClick={onClose} aria-label="关闭" disabled={pending}>×</button></div>
    <label>日历名称<input required={mode.kind==='local'||!!mode.item} autoFocus value={name} onChange={e=>setName(e.target.value)} placeholder={mode.kind==='local'?'输入日历名称':'使用来源名称'}/></label>
    {mode.kind==='subscription'&&!mode.item&&<label>日历 URL<input required value={url} onChange={e=>setUrl(e.target.value)} placeholder="https://example.org/calendar.ics" /></label>}
    <fieldset className="color-field"><legend>颜色</legend>
      <div className="calendar-palette">{CALENDAR_PALETTE.map(item=><button key={item.color} type="button" className="color-swatch" style={{backgroundColor:item.color}} aria-label={item.name} title={item.name} aria-pressed={color===item.color} onClick={()=>setColor(item.color)}/>)}
      <label className="custom-color" title="自定义颜色"><span>自定义</span><input type="color" aria-label="自定义颜色" value={color} onChange={e=>setColor(e.target.value)}/></label>
      </div>
    </fieldset>
    <div className="dialog-actions">{mode.item&&<button type="button" className="danger" disabled={pending} onClick={()=>{if(window.confirm('移除此日历及其日程？'))void perform(onDelete)}}>删除</button>}{mode.item?.kind==='subscription'&&<button type="button" disabled={pending} onClick={()=>void perform(onRefresh)}>刷新</button>}<button type="button" onClick={onClose} disabled={pending}>取消</button><button type="submit" className="primary" disabled={pending}>{pending?'处理中…':'保存'}</button></div>
  </form></div>
}
