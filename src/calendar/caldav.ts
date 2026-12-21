import { DAVClient, getBasicAuthHeaders } from 'tsdav'
import type { CalDAVCredentials, RemoteCalendar } from '../shared/model.js'
import { parseFeed } from './subscription.js'

const MAX_CALENDAR_BYTES = 10 * 1024 * 1024
const MAX_RESPONSE_BYTES = 20 * 1024 * 1024

export function normalizeCalDAVUrl(value: string) {
  const raw = value.trim()
  let url: URL
  try { url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`) } catch { throw new Error('caldav_url') }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) || url.username || url.password || url.hash) throw new Error('caldav_url')
  return url.href
}

/** 只允许读取目标服务器的数据。认证不会随发现结果或重定向发送到其他站点。 */
function clientFor(credentials: CalDAVCredentials, signal: AbortSignal, timeoutMs = 20000) {
  const serverUrl = normalizeCalDAVUrl(credentials.serverUrl)
  const origin = new URL(serverUrl).origin
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString())
    if (url.origin !== origin || url.username || url.password) throw new Error('caldav_redirect')
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    if (!['GET', 'HEAD', 'PROPFIND', 'REPORT', 'OPTIONS'].includes(method)) throw new Error('read_only')
    const response = await fetch(input, { ...init, redirect: 'manual', signal: AbortSignal.any([timeout, ...(init?.signal ? [init.signal] : [])]) })
    if (response.status >= 300 && response.status < 400) {
      const target = response.headers.get('location')
      if (target && new URL(target, url).origin !== origin) { await response.body?.cancel(); throw new Error('caldav_redirect') }
      return response
    }
    if (!response.body) return response
    const parts: Uint8Array[] = []
    const reader = response.body.getReader()
    let bytes = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        bytes += value.byteLength
        if (bytes > MAX_RESPONSE_BYTES) throw new Error('feed_too_large')
        parts.push(value)
      }
    } finally { await reader.cancel().catch(() => {}) }
    const body = new Uint8Array(bytes)
    let offset = 0
    for (const part of parts) { body.set(part, offset); offset += part.byteLength }
    const copy = new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers })
    Object.defineProperty(copy, 'url', { value: response.url })
    return copy
  }
  const client = new DAVClient({ serverUrl, credentials: { username: credentials.username, password: credentials.password }, authMethod: 'Basic', defaultAccountType: 'caldav', fetch: transport, fetchOptions: { signal: timeout } })
  return { client, transport }
}
function safeError(error: unknown): Error {
  const message = error instanceof Error ? error.message : ''
  if (/invalid credentials|401|unauthorized|caldav_auth/i.test(message)) return new Error('caldav_auth')
  if (/403|forbidden|caldav_permission/i.test(message)) return new Error('caldav_permission')
  if (['caldav_url', 'caldav_redirect', 'feed_too_large', 'invalid_feed', 'calendar_share_page', 'caldav_read_failed', 'caldav_timeout'].includes(message)) return new Error(message)
  if (error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name)) return new Error('caldav_timeout')
  return new Error('caldav_failed')
}
export async function discoverCalDAV(credentials: CalDAVCredentials, signal: AbortSignal): Promise<RemoteCalendar[]> {
  try {
    const { client } = clientFor(credentials, signal)
    await client.login()
    const origin = new URL(normalizeCalDAVUrl(credentials.serverUrl)).origin
    const calendars = await client.fetchCalendars()
    const found = new Map<string, RemoteCalendar>()
    for (const calendar of calendars) {
      if (calendar.components?.length && !calendar.components.includes('VEVENT')) continue
      const url = new URL(calendar.url)
      if (url.origin !== origin || url.username || url.password) throw new Error('caldav_redirect')
      found.set(url.href, { url: url.href, name: (typeof calendar.displayName === 'string' ? calendar.displayName.trim() : '').slice(0, 512) || 'CalDAV 日历' })
    }
    return [...found.values()]
  } catch (error) { throw safeError(error) }
}
/** 部分服务器只支持列举资源后按 URL 读取 iCalendar。此路径也适用于缺少 calendar-data 的 REPORT 响应。 */
function resourceUrls(collection: URL, responses: Awaited<ReturnType<DAVClient['propfind']>>) {
  const base = collection.href.endsWith('/') ? collection.href : collection.href + '/'
  const urls = new Set<string>()
  for (const response of responses) {
    if (!response.ok || response.parseError || !response.raw?.multistatus) throw new Error('caldav_read_failed')
    if (!response.href) continue
    const url = new URL(response.href, base)
    if (url.origin !== collection.origin || url.username || url.password) throw new Error('caldav_redirect')
    if (!url.pathname.startsWith(new URL(base).pathname) || url.pathname.endsWith('/') || (response.props?.resourcetype && 'collection' in response.props.resourcetype)) continue
    urls.add(url.href)
  }
  return [...urls]
}
function checkedTexts(data: unknown[]) {
  const texts: string[] = []
  let bytes = 0
  for (const text of data) {
    if (typeof text !== 'string') throw new Error('invalid_feed')
    bytes += Buffer.byteLength(text)
    if (bytes > MAX_CALENDAR_BYTES) throw new Error('feed_too_large')
    parseFeed(text)
    texts.push(text)
  }
  return texts
}
// 诊断只记录状态码和固定的错误类别，避免把远程 XML、URL、日程和密码写入日志。
export type CalDAVDiagnostic = (stage: string, code: string) => void
function failureCode(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  const status = /(?:failed: |returned |HTTP )([1-5]\d\d)\b/i.exec(message)?.[1]
  if (status) return `http_${status}`
  if (/missing calendarData|incomplete response|expected a DAV multistatus|missing href/i.test(message)) return 'incomplete_dav_response'
  return safeError(error).message
}
export async function fetchCalDAVCalendar(credentials: CalDAVCredentials, remoteUrl: string, signal: AbortSignal, diagnostic?: CalDAVDiagnostic): Promise<string[]> {
  const collection = new URL(remoteUrl)
  if (collection.origin !== new URL(normalizeCalDAVUrl(credentials.serverUrl)).origin || collection.username || collection.password) throw new Error('caldav_redirect')
  const isChild = (value: string) => {
    const url = new URL(value)
    const prefix = collection.pathname.endsWith('/') ? collection.pathname : collection.pathname + '/'
    return url.origin === collection.origin && url.pathname.startsWith(prefix) && !url.pathname.endsWith('/')
  }
  try {
    // 常规 calendar-query 自带 calendar-data；兼容只返回 href 的服务器时使用资源读取。
    const { client } = clientFor(credentials, signal, 12000)
    const objects = await client.fetchCalendarObjects({ calendar: { url: collection.href }, useMultiGet: false, urlFilter: isChild })
    if (objects.length) {
      diagnostic?.('calendar_query', `objects_${objects.length}`)
      return checkedTexts(objects.map(object => object.data))
    }
    // 空 REPORT 可能表示空日历，也可能是服务端的非标准响应，核对资源列表。
    diagnostic?.('calendar_query', 'empty')
  } catch (error) {
    diagnostic?.('calendar_query', failureCode(error))
    if (['caldav_auth','caldav_redirect','feed_too_large'].includes(safeError(error).message)) throw safeError(error)
  }
  signal.throwIfAborted()
  try {
    const { client, transport } = clientFor(credentials, signal, 40000)
    const responses = await client.propfind({ url: collection.href, depth: '1', props: {'d:getetag':{},'d:getcontenttype':{},'d:resourcetype':{}} })
    const urls = resourceUrls(collection, responses)
    diagnostic?.('propfind', `responses_${responses.length}_objects_${urls.length}`)
    const texts: string[] = []
    let bytes = 0
    function append(data: unknown[]) {
      for (const text of data) {
        if (typeof text !== 'string') throw new Error('invalid_feed')
        bytes += Buffer.byteLength(text)
        if (bytes > MAX_CALENDAR_BYTES) throw new Error('feed_too_large')
        parseFeed(text)
        texts.push(text)
      }
    }
    // 有些服务（如飞书）允许列出资源和 calendar-multiget，但禁止直接 GET。
    // 列出 href 之后优先使用标准批量接口，必要时再逐项 GET。
    const headers = getBasicAuthHeaders({ username: credentials.username, password: credentials.password })
    for (let index = 0; index < urls.length; index += 100) {
      const batch = urls.slice(index, index + 100)
      let data: unknown[] | undefined
      try {
        const objects = await client.fetchCalendarObjects({ calendar: { url: collection.href }, objectUrls: batch, useMultiGet: true, urlFilter: isChild })
        if (objects.length !== batch.length) throw new Error('caldav_read_failed')
        data = objects.map(object => object.data)
        diagnostic?.('calendar_multiget', `objects_${objects.length}`)
      } catch (error) {
        diagnostic?.('calendar_multiget', failureCode(error))
        if (['caldav_auth', 'caldav_redirect', 'feed_too_large', 'caldav_timeout'].includes(safeError(error).message)) throw safeError(error)
      }
      if (data) { append(data); continue }
      for (let offset = 0; offset < batch.length; offset += 8) {
        const individual = await Promise.all(batch.slice(offset, offset + 8).map(async url => {
          const response = await transport(url, { method:'GET', headers:{ ...headers, Accept:'text/calendar' } })
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          return response.text()
        }))
        append(individual)
      }
      diagnostic?.('resource_get', `success_${batch.length}`)
    }
    return texts
  } catch (error) {
    diagnostic?.('resource_get', failureCode(error))
    const safe = safeError(error)
    throw safe.message === 'caldav_failed' ? new Error('caldav_read_failed') : safe
  }
}
