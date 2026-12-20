import { useRef, useState } from 'react'
import type { Action, TaskRecord } from '../../shared/model.js'

type Editing = { task: TaskRecord; isNew: boolean }
export function Todo({tasks, save}: {tasks:TaskRecord[];save:(action:Action)=>Promise<boolean>}) {
  const [query,setQuery]=useState('')
  const [opened,setOpened]=useState([true,false])
  const [editing,setEditing]=useState<Editing|null>(null)
  const draft=useRef<Editing|null>(null)
  const busy=useRef(false)
  const filter=(done:boolean)=>tasks.filter(t=>t.done===done&&t.title.toLowerCase().includes(query.toLowerCase().trim())).sort((a,b)=>b.order-a.order)
  function edit(task?:TaskRecord){
    const entry={ task: task??{id:crypto.randomUUID(),title:'',done:false,order:Date.now()}, isNew:!task }
    draft.current=entry;setEditing(entry)
    if(!task){setQuery('');setOpened(x=>[true,x[1]])}
  }
  async function finish(cancel=false){
    const entry=draft.current
    if(!entry||busy.current)return
    draft.current=null;setEditing(null)
    const title=entry.task.title.trim()
    if(cancel||!title)return
    busy.current=true
    try { if(!await save({type:'taskPut',task:{...entry.task,title}})&&!draft.current){draft.current=entry;setEditing(entry)} }
    finally{busy.current=false}
  }
  function editor(){return editing&&<input className="task-inline-input" autoFocus aria-label="待办事项内容" placeholder="输入待办事项" value={editing.task.title} onChange={e=>{const next={...editing,task:{...editing.task,title:e.target.value}};draft.current=next;setEditing(next)}} onBlur={()=>void finish()} onKeyDown={e=>{if(e.key==='Enter'||e.key==='Escape'){e.preventDefault();e.stopPropagation();if(!e.nativeEvent.isComposing)void finish(e.key==='Escape')}}}/>}
  return <div className="task-plain-list" onKeyDown={e=>e.stopPropagation()} onKeyUp={e=>e.stopPropagation()}>
    <div className="todo-tools"><label className="todo-search"><i className="fa-solid fa-magnifying-glass"/><input placeholder="搜索待办事项" aria-label="搜索待办事项" value={query} onChange={e=>setQuery(e.target.value)}/></label><button type="button" className="todo-add" aria-label="添加待办事项" title="添加待办事项" onClick={()=>edit()}><i className="fa-solid fa-plus"/></button></div>
    {[false,true].map((done,index)=>{const entries=filter(done);return <section className="todo-section" key={String(done)}><button className="todo-section-toggle" aria-expanded={opened[index]} onClick={()=>setOpened(old=>old.map((v,i)=>i===index?!v:v))}><i className={'fa-solid fa-chevron-'+(opened[index]?'down':'right')}/> {done?'已完成':'进行中'} <span>{entries.length}</span></button>{opened[index]&&<div className="task-lines">
      {!done&&editing?.isNew&&<div className="task-line new-task-row"><input type="checkbox" disabled aria-label="新待办事项"/>{editor()}</div>}
      {entries.map(task=><div key={task.id} className={'task-line '+(done?'completed':'')}><input type="checkbox" aria-label={done?'恢复 '+task.title:'完成 '+task.title} checked={done} onChange={()=>void save({type:'taskPut',task:{...task,done:!done}})}/>{editing?.task.id===task.id?editor():<button className="task-edit-text" title="编辑待办事项" onClick={()=>edit(task)}>{task.title}</button>}<button className="task-delete" aria-label={'删除 '+task.title} onClick={()=>{if(window.confirm('永久删除此待办事项？'))void save({type:'taskDelete',id:task.id})}}>×</button></div>)}
      {!entries.length&&!(editing?.isNew&&!done)&&<div className="task-empty">{query?'没有匹配的待办事项':done?'没有已完成事项':'没有进行中的待办事项'}</div>}
    </div>}</section>})}
  </div>
}
