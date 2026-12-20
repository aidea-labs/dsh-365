import { randomUUID } from 'node:crypto'
import type { Action, CalendarRecord, DateRange, ViewData } from '../shared/model.js'
import type { CalendarStorage } from '../storage.js'
import { fetchFeed, feedEvents, normalizeUrl } from './subscription.js'

/** 所有用户写入由存储领域依序执行；订阅刷新不阻塞本地修改。 */
export class CalendarService {
  private readonly lifetime = new AbortController()
  private readonly pending = new Map<string, Promise<void>>()
  private readonly writes = new Set<Promise<void>>()
  private readonly timer: ReturnType<typeof setInterval>
  constructor(private readonly storage: CalendarStorage, private readonly log: { info(s: string): void; warn(s: string): void }) {
    this.timer = setInterval(() => {
      for (const feed of this.storage.get().feeds) void this.refresh(feed.calendarId).catch(() => {})
    }, 30 * 60_000)
    this.timer.unref()
  }
  view(range: DateRange): ViewData {
    const { feeds, ...rest } = this.storage.get()
    const events = [...rest.events]
    for (const feed of feeds) {
      try { events.push(...feedEvents(feed.calendarId, feed.text, range)) }
      catch { this.log.warn('[dsh-365] Subscription expansion failed') }
    }
    return { ...rest, events }
  }
  mutate(action: Action): Promise<void> {
    if (this.lifetime.signal.aborted) return Promise.reject(new Error('operation_failed'))
    const work = this.perform(action).finally(() => this.writes.delete(work))
    this.writes.add(work)
    return work
  }
  private async perform(action: Action): Promise<void> {
    if (action.type === 'subscribe') {
      let url: string
      try { url = normalizeUrl(action.url) } catch { throw new Error('invalid_url') }
      if (this.storage.get().feeds.some(x => x.url === url)) throw new Error('duplicate_feed')
      const result = await fetchFeed(url, this.lifetime.signal)
      this.lifetime.signal.throwIfAborted()
      const id = randomUUID()
      const refreshed = new Date().toISOString()
      await this.storage.update(state => {
        if (state.feeds.some(x => x.url === url)) throw new Error('duplicate_feed')
        return {
          ...state,
          calendars: [...state.calendars, { id, name: (action.name || result.name || '订阅日历').slice(0, 512), color: action.color, kind: 'subscription', visible: true, refreshed, failed: false }],
          feeds: [...state.feeds, { calendarId: id, url, text: result.content, refreshed, failed: false }],
        }
      })
      this.log.info('[dsh-365] Subscription added')
      return
    }
    if (action.type === 'refresh') return this.refresh(action.id)
    await this.storage.update(state => {
      const calendar = (id: string): CalendarRecord => {
        const found = state.calendars.find(x => x.id === id)
        if (!found) throw new Error('calendar_missing')
        return found
      }
      switch (action.type) {
        case 'calendarCreate': return { ...state, calendars: [...state.calendars, { id: randomUUID(), name: action.name, color: action.color, visible: true, kind: 'local' }] }
        case 'calendarUpdate': {
          calendar(action.id)
          return { ...state, calendars: state.calendars.map(c => c.id === action.id ? { ...c, name: action.name, color: action.color, visible: action.visible } : c) }
        }
        case 'calendarDelete': {
          const target = calendar(action.id)
          if (target.kind === 'local' && state.calendars.filter(c => c.kind === 'local').length === 1) throw new Error('last_calendar')
          return { ...state, calendars: state.calendars.filter(c => c.id !== action.id), events: state.events.filter(e => e.calendarId !== action.id), feeds: state.feeds.filter(f => f.calendarId !== action.id) }
        }
        case 'eventPut': {
          const event = action.event
          if (calendar(event.calendarId).kind !== 'local' || event.id.startsWith('feed:') || event.readOnly) throw new Error('read_only')
          const prior = state.events.find(e => e.id === event.id)
          if (prior?.readOnly) throw new Error('read_only')
          return { ...state, events: [...state.events.filter(e => e.id !== event.id), event] }
        }
        case 'eventDelete': {
          if (action.ids.some(id => id.startsWith('feed:'))) throw new Error('read_only')
          return { ...state, events: state.events.filter(e => !action.ids.includes(e.id)) }
        }
        case 'taskPut': return { ...state, tasks: [...state.tasks.filter(t => t.id !== action.task.id), action.task] }
        case 'taskDelete': return { ...state, tasks: state.tasks.filter(t => t.id !== action.id) }
      }
    })
  }
  refresh(id: string): Promise<void> {
    const running = this.pending.get(id)
    if (running) return running
    const promise = this.refreshOnce(id).finally(() => this.pending.delete(id))
    this.pending.set(id, promise)
    return promise
  }
  private async refreshOnce(id: string) {
    const original = this.storage.get().feeds.find(f => f.calendarId === id)
    if (!original) throw new Error('calendar_missing')
    try {
      const result = await fetchFeed(original.url, this.lifetime.signal)
      this.lifetime.signal.throwIfAborted()
      const refreshed = new Date().toISOString()
      await this.storage.update(s => {
        if (!s.feeds.some(f => f.calendarId === id && f.url === original.url)) return s
        return { ...s, feeds: s.feeds.map(f => f.calendarId === id ? { ...f, text: result.content, refreshed, failed: false } : f), calendars: s.calendars.map(c => c.id === id ? { ...c, refreshed, failed: false } : c) }
      })
      this.log.info('[dsh-365] Subscription refreshed')
    } catch {
      if (this.lifetime.signal.aborted) return
      await this.storage.update(s => ({
        ...s, feeds: s.feeds.map(f => f.calendarId === id ? { ...f, failed: true } : f),
        calendars: s.calendars.map(c => c.id === id ? { ...c, failed: true } : c),
      }))
      this.log.warn('[dsh-365] Subscription refresh failed')
      throw new Error('refresh_failed')
    }
  }
  async close() {
    clearInterval(this.timer)
    this.lifetime.abort()
    await Promise.allSettled([...this.writes, ...this.pending.values()])
  }
}
