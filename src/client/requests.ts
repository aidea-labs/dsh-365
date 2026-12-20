import { API, type Action, type DateRange, type ViewData } from '../shared/model.js'
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, signal: AbortSignal.timeout(25000), cache: 'no-store' })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'operation_failed')
  return data
}
export const getView = (range: DateRange) => request<ViewData>(API + '?' + new URLSearchParams(range))
export const mutate = (action: Action) => request<{ ok: boolean }>(API, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action),
})
const errors: Record<string, string> = {
  invalid_url: '请输入有效的日历订阅地址。', invalid_feed: '该地址没有返回有效的 iCalendar 日历数据。',
  calendar_share_page: '这是日历分享网页，请使用标准的 iCalendar（.ics 或 webcal）订阅地址。', duplicate_feed: '此日历已经订阅。',
  refresh_failed: '订阅刷新失败，请重试。', invalid_input: '请检查标题及时间。', calendar_missing: '日历已不存在。',
  read_only: '订阅日程为只读。', last_calendar: '至少保留一个本地日历。', operation_failed: '保存失败，请重试。',
}
export function explain(error: unknown) { return errors[error instanceof Error ? error.message : ''] ?? '操作失败，请重试。' }
