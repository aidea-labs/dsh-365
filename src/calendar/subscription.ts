import ical, { type DateWithTimeZone, type ParameterValue } from 'node-ical'
import type { DateRange, EventRecord } from '../shared/model.js'

const MAX_FEED = 5 * 1024 * 1024
export function normalizeUrl(value: string) {
  const url = new URL(value.trim().replace(/^webcal:/i, 'https:'))
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('invalid_url')
  url.hash = ''
  return url.href
}
function text(value?: ParameterValue): string {
  return typeof value === 'string' ? value : value?.val ?? ''
}
function day(value: DateWithTimeZone) {
  const zone = value.tz
  if (zone) {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(value)
      return ['year', 'month', 'day'].map(key => parts.find(part => part.type === key)?.value).join('-')
    } catch { /* date-only values use the host's local calendar */ }
  }
  return [String(value.getFullYear()), String(value.getMonth() + 1).padStart(2, '0'), String(value.getDate()).padStart(2, '0')].join('-')
}
export function parseFeed(content: string) {
  if (!/^BEGIN:VCALENDAR\s*$/mi.test(content) || !/^END:VCALENDAR\s*$/mi.test(content)) {
    if (/^\s*(?:<!doctype\s+html\b|<html\b)/i.test(content)) throw new Error('calendar_share_page')
    throw new Error('invalid_feed')
  }
  const parsed = ical.sync.parseICS(content)
  if (!parsed.vcalendar) throw new Error('invalid_feed')
  return parsed
}
export async function fetchFeed(url: string, signal: AbortSignal) {
  const res = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) })
  if (!res.ok || !res.body) throw new Error('refresh_failed')
  const reader = res.body.getReader()
  let length = 0
  const decoder = new TextDecoder()
  let content = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > MAX_FEED) throw new Error('feed_too_large')
      content += decoder.decode(value, { stream: true })
    }
    content += decoder.decode()
  } finally { await reader.cancel().catch(() => {}) }
  const parsed = parseFeed(content)
  return { content, name: text(parsed.vcalendar?.['WR-CALNAME'] as ParameterValue | undefined) }
}
export function feedEvents(calendarId: string, content: string, range: DateRange): EventRecord[] {
  const parsed = parseFeed(content)
  const output = new Map<string, EventRecord>()
  // The extra day preserves date-only events across display time zones.
  const from = new Date(Date.parse(range.start) - 86400000)
  const to = new Date(Date.parse(range.end) + 86400000)
  for (const event of Object.values(parsed)) {
    if (event?.type !== 'VEVENT' || event.status === 'CANCELLED' || !event.start) continue
    for (const item of ical.expandRecurringEvent(event, { from, to, expandOngoing: true })) {
      if (item.event.status === 'CANCELLED') continue
      const start = item.isFullDay ? day(item.start) : item.start.toISOString()
      let end = item.isFullDay ? day(item.end) : item.end.toISOString()
      if (end <= start) end = item.isFullDay ? new Date(Date.parse(start) + 86400000).toISOString().slice(0,10) : new Date(Date.parse(start) + 3600000).toISOString()
      const key = 'feed:' + calendarId + ':' + event.uid + ':' + (item.event.recurrenceid?.toISOString() ?? start)
      output.set(key, { id: key, calendarId, title: text(item.summary).trim() || '（无标题）', allDay: item.isFullDay, start, end, notes: text(item.event.description), readOnly: true })
    }
  }
  return [...output.values()]
}
