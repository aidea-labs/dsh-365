import { randomUUID } from 'node:crypto'
import { credentialKey, type CredentialProvider } from '@deepseek-ai/dsh-credentials'
import type { Action, CalDAVAccountView, CalDAVCredentials, CalDAVSource, CalDAVSubscription, CalendarRecord, DateRange, ViewData } from '../shared/model.js'
import { discoverCalDAV, fetchCalDAVCalendar, normalizeCalDAVUrl, type CalDAVDiagnostic } from './caldav.js'
import type { CalendarStorage } from '../storage.js'
import { fetchFeed, feedEvents, normalizeUrl } from './subscription.js'

type MutationResult = void | { failed: number; total: number }
/** 所有用户写入由存储领域依序执行；订阅刷新不阻塞本地修改。 */
export class CalendarService {
  private readonly lifetime = new AbortController()
  private readonly pending = new Map<string, Promise<void>>()
  private readonly writes = new Set<Promise<MutationResult>>()
  // 凭据变更和订阅删除需按顺序完成，防止最后一个日历被删除时丢失新订阅的凭据。
  private accountWrites: Promise<void> = Promise.resolve()
  private readonly timer: ReturnType<typeof setInterval>
  constructor(private readonly storage: CalendarStorage, private readonly log: { info(s: string): void; warn(s: string): void }, private readonly credentials?: Pick<CredentialProvider, 'readRecord' | 'modifyRecord' | 'deleteRecord'>) {
    this.timer = setInterval(() => {
      const state = this.storage.get()
      for (const feed of [...state.feeds, ...state.caldavSources]) void this.refresh(feed.calendarId).catch(() => {})
    }, 30 * 60_000)
    this.timer.unref()
  }
  view(range: DateRange): ViewData {
    const { feeds, caldavSources, calendars, tasks, events: localEvents } = this.storage.get()
    const events = new Map(localEvents.map(event => [event.id, event]))
    for (const feed of feeds) {
      try { for (const event of feedEvents(feed.calendarId, feed.text, range)) events.set(event.id, event) }
      catch { this.log.warn('[dsh-365] Subscription expansion failed') }
    }
    for (const source of caldavSources) {
      for (const text of source.texts) {
        try { for (const event of feedEvents(source.calendarId, text, range)) events.set(event.id, event) }
        catch { this.log.warn('[dsh-365] CalDAV event expansion failed') }
      }
    }
    const accounts = new Map<string, CalDAVAccountView>()
    for (const source of caldavSources) {
      const existing = accounts.get(source.accountId)
      if (existing) existing.calendarIds.push(source.calendarId)
      else accounts.set(source.accountId, { id: source.accountId, name: source.accountName || `CalDAV · ${source.username}`, accountName: source.accountName, server: new URL(source.serverUrl).hostname, calendarIds: [source.calendarId] })
    }
    return { calendars, tasks, events: [...events.values()], caldavAccounts: [...accounts.values()] }
  }
  mutate(action: Action): Promise<MutationResult> {
    if (this.lifetime.signal.aborted) return Promise.reject(new Error('operation_failed'))
    const accountWrite = action.type === 'caldavSubscribe' || action.type === 'caldavPassword' || action.type === 'caldavRename' || (action.type === 'calendarDelete' && this.storage.get().caldavSources.some(source => source.calendarId === action.id))
    const operation = accountWrite ? this.accountWrites.then(() => this.perform(action)) : this.perform(action)
    if (accountWrite) this.accountWrites = operation.then(() => {}, () => {})
    const work = operation.finally(() => this.writes.delete(work))
    this.writes.add(work)
    return work
  }
  async discover(credentials: CalDAVCredentials) {
    const calendars = await discoverCalDAV(credentials, this.lifetime.signal)
    const serverUrl = normalizeCalDAVUrl(credentials.serverUrl)
    const subscribed = new Set(this.storage.get().caldavSources.filter(item => item.serverUrl === serverUrl && item.username === credentials.username).map(item => item.remoteUrl))
    return calendars.map(calendar => ({ ...calendar, subscribed: subscribed.has(calendar.url) }))
  }
  private credentialStore() {
    if (!this.credentials) throw new Error('caldav_credentials')
    return this.credentials
  }
  private accountKey(accountId: string) { return credentialKey('dsh-365', `caldav-${accountId}`) }
  private async accountCredentials(source: CalDAVSource): Promise<CalDAVCredentials> {
    const record = await this.credentialStore().readRecord(this.accountKey(source.accountId))
    const payload = record?.kind === 'grant' ? record.payload : undefined
    const password = typeof payload === 'object' && payload !== null && 'password' in payload ? payload.password : undefined
    if (typeof password !== 'string' || !password) throw new Error('caldav_auth')
    return { serverUrl: source.serverUrl, username: source.username, password }
  }
  private async subscribeCalDAV(action: CalDAVSubscription) {
    const store = this.credentialStore()
    let serverUrl: string
    try { serverUrl = normalizeCalDAVUrl(action.serverUrl) } catch { throw new Error('caldav_url') }
    const credentials = { serverUrl, username: action.username, password: action.password }
    const signal = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(90000)])
    const found = new Map((await discoverCalDAV(credentials, signal)).map(calendar => [calendar.url, calendar]))
    const requested = action.calendars.map(calendar => {
      const remote = found.get(calendar.url)
      if (!remote) throw new Error('caldav_calendar_missing')
      return { ...remote, color: calendar.color }
    })
    const duplicate = (source: CalDAVSource, url: string) => source.serverUrl === serverUrl && source.username === credentials.username && source.remoteUrl === url
    if (new Set(requested.map(calendar => calendar.url)).size !== requested.length || requested.some(calendar => this.storage.get().caldavSources.some(source => duplicate(source, calendar.url)))) throw new Error('duplicate_feed')
    const existingAccount = this.storage.get().caldavSources.find(source => source.serverUrl === serverUrl && source.username === credentials.username)
    const accountId = existingAccount?.accountId ?? randomUUID()
    const accountName = action.accountName?.trim() || existingAccount?.accountName
    const results: { calendar: typeof requested[number]; texts: string[]; id: string; failed: boolean }[] = []
    for (let index = 0; index < requested.length; index += 3) {
      const batch = await Promise.all(requested.slice(index, index + 3).map(async (calendar, offset) => {
        const id = randomUUID()
        try {
          const texts = await fetchCalDAVCalendar(credentials, calendar.url, signal, this.caldavDiagnostic(index + offset + 1))
          return { calendar, texts, id, failed: false }
        } catch {
          return { calendar, texts: [], id, failed: true }
        }
      }))
      results.push(...batch)
    }
    this.lifetime.signal.throwIfAborted()
    const key = this.accountKey(accountId)
    const previous = await store.readRecord(key)
    await store.modifyRecord(key, async () => ({ kind: 'grant', payload: { password: credentials.password } }))
    try {
      await this.storage.update(state => {
        if (requested.some(calendar => state.caldavSources.some(source => duplicate(source, calendar.url)))) throw new Error('duplicate_feed')
        const refreshed = new Date().toISOString()
        return {
          ...state,
          calendars: [...state.calendars, ...results.map(({calendar,id,failed}) => ({ id, name: calendar.name, color: calendar.color, kind: 'subscription' as const, source: 'caldav' as const, visible: true, refreshed: failed ? undefined : refreshed, failed }))],
          caldavSources: [...state.caldavSources.map(source => source.accountId === accountId ? { ...source, accountName } : source), ...results.map(({calendar,texts,id,failed}) => ({ calendarId: id, accountId, accountName, serverUrl, username: credentials.username, remoteUrl: calendar.url, texts, refreshed: failed ? undefined : refreshed, failed }))],
        }
      })
    } catch (error) {
      try { if (previous) await store.modifyRecord(key, async () => previous); else await store.deleteRecord(key) }
      catch { this.log.warn('[dsh-365] CalDAV credential cleanup failed') }
      throw error
    }
    const failed = results.filter(result => result.failed).length
    this.log.info(`[dsh-365] CalDAV calendars added: ${results.length}, failed: ${failed}`)
    return { failed, total: results.length }
  }
  private caldavDiagnostic(index?: number, trace?: string[]): CalDAVDiagnostic {
    return (stage, code) => {
      const detail = `${stage}: ${code}`
      trace?.push(detail)
      this.log.info(`[dsh-365] CalDAV ${index === undefined ? 'refresh' : `calendar ${index}`} ${detail}`)
    }
  }
  private async updateCalDAVPassword(id: string, password: string) {
    const source = this.storage.get().caldavSources.find(item => item.calendarId === id)
    if (!source) throw new Error('calendar_missing')
    const credentials = { serverUrl: source.serverUrl, username: source.username, password }
    const texts = await fetchCalDAVCalendar(credentials, source.remoteUrl, this.lifetime.signal, this.caldavDiagnostic())
    this.lifetime.signal.throwIfAborted()
    if (!this.storage.get().caldavSources.some(item => item.accountId === source.accountId)) throw new Error('calendar_missing')
    await this.credentialStore().modifyRecord(this.accountKey(source.accountId), async () => ({ kind: 'grant', payload: { password } }))
    await this.saveCalDAVRefresh(source, texts)
    if (!this.storage.get().caldavSources.some(item => item.accountId === source.accountId)) {
      await this.credentialStore().deleteRecord(this.accountKey(source.accountId))
      throw new Error('calendar_missing')
    }
    this.log.info('[dsh-365] CalDAV credentials updated')
  }
  private async saveCalDAVRefresh(source: CalDAVSource, texts: string[], diagnostics?: string[]) {
    const refreshed = new Date().toISOString()
    await this.storage.update(state => {
      if (!state.caldavSources.some(item => item.calendarId === source.calendarId && item.accountId === source.accountId)) return state
      return { ...state,
        caldavSources: state.caldavSources.map(item => item.calendarId === source.calendarId ? { ...item, texts, refreshed, failed: false, diagnostics } : item),
        calendars: state.calendars.map(item => item.id === source.calendarId ? { ...item, refreshed, failed: false } : item),
      }
    })
  }
  private async perform(action: Action): Promise<MutationResult> {
    this.lifetime.signal.throwIfAborted()
    if (action.type === 'caldavSubscribe') return this.subscribeCalDAV(action)
    if (action.type === 'caldavPassword') return this.updateCalDAVPassword(action.id, action.password)
    if (action.type === 'caldavRename') {
      await this.storage.update(state => {
        if (!state.caldavSources.some(item => item.accountId === action.accountId)) throw new Error('calendar_missing')
        return { ...state, caldavSources: state.caldavSources.map(item => item.accountId === action.accountId ? { ...item, accountName: action.accountName || undefined } : item) }
      })
      return
    }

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
    const deleting = action.type === 'calendarDelete' ? this.storage.get().caldavSources.find(source => source.calendarId === action.id) : undefined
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
          return { ...state, calendars: state.calendars.filter(c => c.id !== action.id), events: state.events.filter(e => e.calendarId !== action.id), feeds: state.feeds.filter(f => f.calendarId !== action.id), caldavSources: state.caldavSources.filter(f => f.calendarId !== action.id) }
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
    if (deleting && !this.storage.get().caldavSources.some(source => source.accountId === deleting.accountId)) {
      await this.credentialStore().deleteRecord(this.accountKey(deleting.accountId)).catch(() => this.log.warn('[dsh-365] CalDAV credential cleanup failed'))
    }
  }
  refresh(id: string): Promise<void> {
    const running = this.pending.get(id)
    if (running) return running
    const promise = this.refreshOnce(id).finally(() => this.pending.delete(id))
    this.pending.set(id, promise)
    return promise
  }
  private async refreshOnce(id: string) {
    const source = this.storage.get().caldavSources.find(item => item.calendarId === id)
    if (source) {
      const diagnostics: string[] = []
      try {
        const texts = await fetchCalDAVCalendar(await this.accountCredentials(source), source.remoteUrl, this.lifetime.signal, this.caldavDiagnostic(undefined, diagnostics))
        this.lifetime.signal.throwIfAborted()
        await this.saveCalDAVRefresh(source, texts, diagnostics)
        this.log.info('[dsh-365] CalDAV calendar refreshed')
      } catch (error) {
        if (this.lifetime.signal.aborted) return
        await this.storage.update(state => ({ ...state,
          caldavSources: state.caldavSources.map(item => item.calendarId === id ? { ...item, failed: true, diagnostics } : item),
          calendars: state.calendars.map(item => item.id === id ? { ...item, failed: true } : item),
        }))
        this.log.warn('[dsh-365] CalDAV refresh failed')
        throw error
      }
      return
    }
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
