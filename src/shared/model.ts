import { z } from 'zod'
import { DEFAULT_CALENDAR_COLOR } from './palette.js'

const id = z.string().min(1).max(512)
const name = z.string().trim().min(1).max(512)
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const date = z.iso.date()
const instant = z.iso.datetime({ offset: true })
export const calendarSchema = z.object({ id, name, color, visible: z.boolean(), kind: z.enum(['local', 'subscription']), source: z.literal('caldav').optional(), refreshed: z.string().optional(), failed: z.boolean().optional() })
export const eventSchema = z.object({
  id, calendarId: id, title: name, allDay: z.boolean(), start: z.string(), end: z.string(), notes: z.string().max(100000).default(''), readOnly: z.boolean().default(false),
}).superRefine((value, ctx) => {
  const schema = value.allDay ? date : instant
  if (!schema.safeParse(value.start).success || !schema.safeParse(value.end).success || Date.parse(value.end) <= Date.parse(value.start)) {
    ctx.addIssue({ code: 'custom', message: 'invalid_time' })
  }
})
export const taskSchema = z.object({ id, title: name, done: z.boolean(), order: z.number().finite() })
export const feedSchema = z.object({ calendarId: id, url: z.string(), text: z.string(), refreshed: z.string(), failed: z.boolean() })
const caldavUrl = z.string().trim().min(1).max(8192)
const caldavPassword = z.string().min(1).max(4096)
const caldavAccountName = z.string().trim().max(128)
const caldavCredentialsSchema = z.object({ serverUrl: caldavUrl, username: z.string().trim().min(1).max(512), password: caldavPassword })
export const caldavDiscoverySchema = caldavCredentialsSchema.extend({ type: z.literal('caldavDiscover') })
export const caldavSubscriptionSchema = caldavCredentialsSchema.extend({
  type: z.literal('caldavSubscribe'), accountName: caldavAccountName.optional(), calendars: z.array(z.object({ url: caldavUrl, color })).min(1).max(50),
})
const caldavSourceSchema = z.object({ calendarId: id, accountId: id, accountName: caldavAccountName.optional(), serverUrl: caldavUrl, username: z.string().min(1).max(512), remoteUrl: caldavUrl, texts: z.array(z.string()), refreshed: z.string().optional(), failed: z.boolean(), diagnostics: z.array(z.string()).optional() })
export const stateSchema = z.object({ calendars: z.array(calendarSchema), events: z.array(eventSchema), tasks: z.array(taskSchema), feeds: z.array(feedSchema), caldavSources: z.array(caldavSourceSchema).default([]) })
export const rangeSchema = z.object({ start: instant, end: instant }).refine(x => Date.parse(x.end) > Date.parse(x.start) && Date.parse(x.end) - Date.parse(x.start) <= 400 * 86400000)
export const actionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('calendarCreate'), name, color }),
  z.object({ type: z.literal('calendarUpdate'), id, name, color, visible: z.boolean() }),
  z.object({ type: z.literal('calendarDelete'), id }),
  z.object({ type: z.literal('subscribe'), url: z.string().max(8192), name: z.string().trim().max(512), color }),
  caldavSubscriptionSchema,
  z.object({ type: z.literal('caldavPassword'), id, password: caldavPassword }),
  z.object({ type: z.literal('caldavRename'), accountId: id, accountName: caldavAccountName }),
  z.object({ type: z.literal('refresh'), id }),
  z.object({ type: z.literal('eventPut'), event: eventSchema }),
  z.object({ type: z.literal('eventDelete'), ids: z.array(id).min(1).max(500) }),
  z.object({ type: z.literal('taskPut'), task: taskSchema }),
  z.object({ type: z.literal('taskDelete'), id }),
])
export type CalendarRecord = z.infer<typeof calendarSchema>
export type EventRecord = z.infer<typeof eventSchema>
export type TaskRecord = z.infer<typeof taskSchema>
export type State = z.infer<typeof stateSchema>
export type CalDAVAccountView = { id: string; name: string; accountName?: string; server: string; calendarIds: string[] }
export type ViewData = Pick<State, 'calendars' | 'events' | 'tasks'> & { caldavAccounts: CalDAVAccountView[] }
export type CalDAVCredentials = z.infer<typeof caldavCredentialsSchema>
export type CalDAVSubscription = z.infer<typeof caldavSubscriptionSchema>
export type CalDAVSource = z.infer<typeof caldavSourceSchema>
export type RemoteCalendar = { url: string; name: string; subscribed?: boolean }
export type DateRange = z.infer<typeof rangeSchema>
export type Action = z.infer<typeof actionSchema>
export const API = '/api/dsh-365/calendar'
export const initialState: State = {
  calendars: [{ id: 'personal', name: '个人', color: DEFAULT_CALENDAR_COLOR, visible: true, kind: 'local' }],
  events: [], tasks: [], feeds: [], caldavSources: [],
}
