import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CalendarView } from './calendar/view.js'
import styles from './bundled.css'

const panelId='dsh-365' as MainPanelId
export const name='dsh-365-client'
export const inject=['slots']
function CalendarIcon({size}:PropsRuntime<'sidebar.panellist'>) {
  return <svg width={size} height={size} viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.8" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18M8 14h2m4 0h2m-8 4h2m4 0h2"/></svg>
}
/** Shadow DOM 把第三方主题和全局选择器约束在本扩展之内。 */
function Panel() {
  const host=useRef<HTMLDivElement>(null)
  const [target,setTarget]=useState<HTMLElement|null>(null)
  useLayoutEffect(()=>{
    const node=host.current!
    const shadow=node.shadowRoot??node.attachShadow({mode:'open'})
    const style=document.createElement('style');style.textContent=styles
    const fonts=document.createElement('style');fonts.textContent=(styles.match(/@font-face\s*\{[^}]*\}/g)??[]).join('\n'); document.head.append(fonts)
    const root=document.createElement('div');root.className='dsh365-root'
    shadow.append(style,root);setTarget(root)
    return ()=>{root.remove();style.remove();fonts.remove()}
  },[])
  return <div ref={host} style={{width:'100%',height:'100%',minHeight:0,minWidth:0,display:'flex',flex:1,overflow:'hidden'}}>{target&&createPortal(<CalendarView/>,target)}</div>
}
export function apply(ctx:Context) {
  ctx.slots.inject('main',()=>ctx.slots.register({name:'main',key:panelId},Panel))
  ctx.slots.inject('sidebar.panellist',()=>ctx.slots.register({name:'sidebar.panellist',id:panelId,order:5,label:()=> 'DSH 365'},CalendarIcon))
}
