import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { BryntumCalendarProps } from '@bryntum/calendar-react-community'
import { BryntumCalendar, EventModel, DayView, LocaleManager } from './bryntum.js'
import type { Action, CalDAVAccountView, CalendarRecord, DateRange, EventRecord, ViewData } from '../../shared/model.js'
import { CALENDAR_PALETTE, calendarColor, nextCalendarColor } from '../../shared/palette.js'
import { getView, mutate, explain } from '../requests.js'
import { CalendarDialog, CalDAVAccountDialog, CalendarGroup, MiniCalendar, dayKey, type DialogMode } from './sidebar.js'
import { Todo } from './todo.js'

class DshEvent extends EventModel { static fields = ['description'] }
const eventStoreConfig = { modelClass: DshEvent }
const modeDefaults = {
  dayStartTime:0, dayEndTime:24, visibleStartTime:8, hourHeight:60,
  eventRenderer({renderData}: {renderData:{eventColor:string;style:Record<string,string|number|null>}}) {
    const preset=CALENDAR_PALETTE.find(item=>item.color===renderData.eventColor?.toLowerCase())
    if(preset) {
      renderData.style['--dsh-event-bg']=preset.background
      renderData.style['--dsh-event-text']=preset.text
    }
  },
}
function localDate(s: string) { return new Date(s.length===10?s+'T00:00:00':s) }
function displayEvent(event: EventRecord) {
  return { id:event.id, name:event.title, resourceId:event.calendarId, startDate:localDate(event.start), endDate:localDate(event.end), allDay:event.allDay, description:event.notes, readOnly:event.readOnly, draggable:!event.readOnly, resizable:!event.readOnly }
}
function rangeFor(date: Date): DateRange {
  return { start:new Date(date.getFullYear(),date.getMonth()-1,1).toISOString(), end:new Date(date.getFullYear(),date.getMonth()+2,1).toISOString() }
}
function sameRange(a:DateRange,b:DateRange){return a.start===b.start&&a.end===b.end}
type NativeValues = { name?: string; startDate?: Date; endDate?: Date; allDay?:boolean; description?:string }
function eventRecord(record: EventModel, values:NativeValues={}, calendarId?:string):EventRecord {
  const start=values.startDate??record.startDate
  const end=values.endDate??record.endDate
  const allDay=values.allDay??record.allDay
  return {
    id:String(record.id), calendarId:calendarId??String(record.resourceId), title:values.name??record.name,
    start:allDay?dayKey(start):start.toISOString(), end:allDay?dayKey(end):end.toISOString(),
    allDay, notes:values.description??String(record.get('description')??''),readOnly:!!record.readOnly,
  }
}

export function CalendarView() {
  const ref=useRef<BryntumCalendar>(null)
  const root=useRef<HTMLDivElement>(null)
  const [date,setDate]=useState(()=>new Date())
  const [range,setRange]=useState(()=>rangeFor(date))
  const currentRange=useRef(range)
  currentRange.current=range
  const [data,setData]=useState<ViewData|null>(null)
  const [error,setError]=useState('')
  const [dialog,setDialog]=useState<DialogMode|null>(null)
  const [accountDialog,setAccountDialog]=useState<CalDAVAccountView|null>(null)
  const [query,setQuery]=useState('')
  const [todoOpen,setTodoOpen]=useState(false)
  const [todoMount,setTodoMount]=useState<Element|null>(null)
  const [mounted,setMounted]=useState(false)
  const loading=useRef(0)
  const reload=useCallback(async()=>{
    const sequence=++loading.current
    try{
      const result=await getView(currentRange.current)
      if(sequence===loading.current)setData(result)
    }catch(e){if(sequence===loading.current)setError(explain(e))}
  },[])
  useEffect(()=>{void reload()},[range,reload])
  useEffect(()=>{const timer=setInterval(()=>void reload(),60000);return()=>{clearInterval(timer);loading.current++}},[reload])
  useEffect(()=>{LocaleManager.applyLocale('ZhCn');setMounted(true)},[])
  useEffect(()=>{
    if(!mounted||!data)return
    const timer=setTimeout(()=>{const view=ref.current?.instance?.activeView;if(view instanceof DayView)void view.scrollTo(8,{animate:false})},180)
    return ()=>clearTimeout(timer)
  },[mounted,data!==null])
  const save=useCallback(async(action:Action, native=false)=>{
    setError('')
    try{
      const result=await mutate(action)
      if(native)setTimeout(()=>void reload(),200)
      else await reload()
      if(result.failed)setError(`${result.failed} 个日历读取失败，请点击对应日历的刷新按钮重试。`)
      return true
    }catch(e){setError(explain(e));return false}
  },[reload])
  useEffect(()=>{
    const pane=ref.current?.instance?.widgetMap.todoPane
    if(!pane)return
    pane.hidden=!todoOpen
    setTodoMount(todoOpen?pane.element.querySelector('.todo-portal-mount'):null)
  },[todoOpen,mounted,data!==null])
  // 不改变 Bryntum 内部工具栏宽度，待办事项作为内容区原生 Widget。
  const items=useMemo(()=>({todoPane:{type:'widget',weight:200,flex:'0 0 min(340px, 34%)',width:340,hidden:true,cls:'dsh-todo-pane',html:'<div class="todo-portal-mount"></div>'}}),[])
  const tbar=useMemo(()=>({items:{todoButton:{type:'button',text:'待办事项',icon:'fa-solid fa-list-check',cls:'dsh-todo-button',weight:800,onClick:()=>setTodoOpen(value=>!value)}}}),[])
  const calendars=data?.calendars??[]
  const selected=calendars.find(c=>c.kind==='local'&&c.visible)??calendars.find(c=>c.kind==='local')
  const resources=useMemo(()=>calendars.map(c=>({id:c.id,name:c.name,eventColor:calendarColor(c.color)})),[calendars])
  const records=useMemo(()=>data?.events.map(displayEvent)??[],[data?.events])
  useEffect(()=>{
    const store=ref.current?.instance?.eventStore
    if(!store||!data)return
    const visible=new Set(data.calendars.filter(c=>c.visible).map(c=>c.id))
    const text=query.trim().toLowerCase()
    store.filter({id:'dsh365-filter',filterBy:r=>visible.has(String(r.resourceId))&&(!text||r.name?.toLowerCase().includes(text))})
  },[data,query,mounted])
  const beforeSave:BryntumCalendarProps['onBeforeEventSave']=async({eventRecord:record,values,resourceRecords})=>{
    return save({type:'eventPut',event:eventRecord(record,values,resourceRecords[0]?String(resourceRecords[0].id):undefined)},true)
  }
  function move(record:EventModel,start:Date,end:Date,resourceId?:string){return save({type:'eventPut',event:eventRecord(record,{startDate:start,endDate:end},resourceId)},true)}
  const toggle=(item:CalendarRecord)=>void save({type:'calendarUpdate',id:item.id,name:item.name,color:item.color,visible:!item.visible})
  const open=(item:CalendarRecord)=>setDialog({kind:item.kind,item})
  const refresh=(item:CalendarRecord)=>void save({type:'refresh',id:item.id})
  function navigate(d:Date) {setDate(d);if(ref.current?.instance)ref.current.instance.date=d;else setRange(rangeFor(d))}
  const getRange:BryntumCalendarProps['onDateRangeChange']=({new:next})=>{
    const nextRange={start:next.startDate.toISOString(),end:next.endDate.toISOString()}
    setRange(old=>sameRange(old,nextRange)?old:nextRange)
  }
  return <div className="workspace" ref={root}>
    <aside className="sidebar" aria-label="日历导航">
      <button className="new-event" disabled={!data} onClick={()=>{const when=new Date(date);when.setHours(9,0,0,0);ref.current?.instance?.createEvent(when)}}><i className="fa-solid fa-plus"/> 新建日程</button>
      <MiniCalendar date={date} onPick={navigate}/>
      <div className="sidebar-search"><i className="fa-solid fa-magnifying-glass"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索日程" aria-label="搜索日程"/>{query&&<button className="icon-button" onClick={()=>setQuery('')} aria-label="清除搜索">×</button>}</div>
      <CalendarGroup title="我的日历" records={calendars.filter(c=>c.kind==='local')} onToggle={toggle} onEdit={open} onAdd={()=>setDialog({kind:'local'})}/>
      <CalendarGroup title="订阅日历" accounts={data?.caldavAccounts??[]} onEditAccount={setAccountDialog} records={calendars.filter(c=>c.kind==='subscription')} onToggle={toggle} onEdit={open} onRefresh={refresh}/>
      <button className="subscribe" onClick={()=>setDialog({kind:'subscription'})}><i className="fa-solid fa-link"/> 添加订阅</button>
    </aside>
    <section className="content">
      {mounted&&data?<BryntumCalendar ref={ref} date={date} mode="week" detectCSSCompatibilityIssues={false} tbar={tbar} items={items} weekStartDay={1}
        modeDefaults={modeDefaults} modes={{day:true,week:true,month:true,year:true,agenda:true,list:null}}
        events={records} eventStore={eventStoreConfig} resources={resources} height="100%" width="100%" defaultCalendar={selected?.id}
        eventEditFeature={{items:{notes:{type:'textareafield',name:'description',label:'备注',weight:700}}}}
        onDateRangeChange={getRange} onDateChange={({date})=>setDate(date)}
        onBeforeEventSave={beforeSave}
        onBeforeDragMoveEnd={({eventRecord,newStartDate,newEndDate,resourceRecord})=>move(eventRecord,newStartDate,newEndDate,resourceRecord?String(resourceRecord.id):undefined)}
        onBeforeDragResizeEnd={({eventRecord,newStartDate,newEndDate})=>move(eventRecord,newStartDate,newEndDate)}
        onBeforeEventDelete={({eventRecords,context})=>{void save({type:'eventDelete',ids:eventRecords.map(e=>String(e.id))},true).then(ok=>{(context.finalize as unknown as (remove:boolean)=>void)(ok)});return false}}
      />:<div className="loading">{error?<button onClick={()=>void reload()}>重试</button>:'加载日历…'}</div>}
      {todoOpen&&todoMount&&data&&createPortal(<Todo tasks={data.tasks} save={save}/>,todoMount)}
    </section>
    {error&&<div className="error-banner" role="alert">{error}<button aria-label="关闭提示" onClick={()=>setError('')}>×</button></div>}
    {accountDialog&&<CalDAVAccountDialog account={accountDialog} onClose={()=>setAccountDialog(null)} onSave={accountName=>save({type:'caldavRename',accountId:accountDialog.id,accountName})}/>}
    {dialog&&<CalendarDialog key={dialog.item?.id??dialog.kind} mode={dialog} defaultColor={nextCalendarColor(calendars.map(c=>c.color))} usedColors={calendars.map(c=>c.color)} onClose={()=>setDialog(null)}
      onSave={(name,color,url)=>save(dialog.item?{type:'calendarUpdate',id:dialog.item.id,name,color,visible:dialog.item.visible}:dialog.kind==='subscription'?{type:'subscribe',name,color,url}:{type:'calendarCreate',name,color})}
      onSubscribe={action=>save(action)} onPassword={password=>dialog.item?save({type:'caldavPassword',id:dialog.item.id,password}):Promise.resolve(false)}
      onDelete={()=>dialog.item?save({type:'calendarDelete',id:dialog.item.id}):Promise.resolve(false)}
      onRefresh={()=>dialog.item?save({type:'refresh',id:dialog.item.id}):Promise.resolve(false)}/>}
  </div>
}
