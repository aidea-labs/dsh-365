import { API, type Action, type CalDAVCredentials, type RemoteCalendar, type DateRange, type ViewData } from '../shared/model.js'
async function request<T>(path: string, init?: RequestInit, timeout=25000): Promise<T> {
  const res = await fetch(path, { ...init, signal: AbortSignal.timeout(timeout), cache: 'no-store' })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'operation_failed')
  return data
}
export const getView = (range: DateRange) => request<ViewData>(API + '?' + new URLSearchParams(range))
export const mutate = (action: Action) => request<{ ok: boolean; failed?: number; total?: number }>(API, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action),
},action.type==='caldavSubscribe'?110000:action.type==='refresh'||action.type==='caldavPassword'?65000:25000)
export const discoverCalDAV = (credentials: CalDAVCredentials) => request<{ calendars: RemoteCalendar[] }>(API, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'caldavDiscover', ...credentials }),
})
const errors: Record<string, string> = {
  caldav_url: '请输入 HTTPS CalDAV 服务器地址。', caldav_redirect: '日历服务器指向其他站点，请直接填写实际 CalDAV 服务器地址。', caldav_auth: 'CalDAV 登录失败，请检查用户名与专用密码。', caldav_failed: '无法连接 CalDAV，请确认服务器地址后重试。', caldav_read_failed: '已连接账户，但该日历的日程读取失败，请重试刷新。', caldav_permission: '日历服务器拒绝读取此日历，请检查访问权限。', caldav_timeout: '日历同步超时，请重试刷新。', caldav_credentials: '当前 DSH 凭据服务不可用。', caldav_calendar_missing: '远程日历已变更，请重新连接。', feed_too_large: '订阅数据太大，无法完成同步。',
  invalid_url: '请输入有效的日历订阅地址。', invalid_feed: '该地址没有返回有效的 iCalendar 日历数据。',
  calendar_share_page: '这是日历分享网页，请使用标准的 iCalendar（.ics 或 webcal）订阅地址。', duplicate_feed: '此日历已经订阅。',
  refresh_failed: '订阅刷新失败，请重试。', invalid_input: '请检查标题及时间。', calendar_missing: '日历已不存在。',
  read_only: '订阅日程为只读。', last_calendar: '至少保留一个本地日历。', operation_failed: '保存失败，请重试。',
}
export function explain(error: unknown) { return errors[error instanceof Error ? error.message : ''] ?? '操作失败，请重试。' }
