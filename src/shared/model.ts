import { z } from 'zod'
import { DEFAULT_CALENDAR_COLOR } from './palette.js'

const id = z.string().min(1).max(512)
const name = z.string().trim().min(1).max(512)
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const date = z.iso.date()
const instant = z.iso.datetime({ offset: true })
export const calendarSchema = z.object({ id, name, color, visible: z.boolean(), kind: z.enum(['local', 'subscription']), refreshed: z.string().optional(), failed: z.boolean().optional() })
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
export const stateSchema = z.object({ calendars: z.array(calendarSchema), events: z.array(eventSchema), tasks: z.array(taskSchema), feeds: z.array(feedSchema) })
export const rangeSchema = z.object({ start: instant, end: instant }).refine(x => Date.parse(x.end) > Date.parse(x.start) && Date.parse(x.end) - Date.parse(x.start) <= 400 * 86400000)
export const actionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('calendarCreate'), name, color }),
  z.object({ type: z.literal('calendarUpdate'), id, name, color, visible: z.boolean() }),
  z.object({ type: z.literal('calendarDelete'), id }),
  z.object({ type: z.literal('subscribe'), url: z.string().max(8192), name: z.string().trim().max(512), color }),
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
export type ViewData = Omit<State, 'feeds'>
export type DateRange = z.infer<typeof rangeSchema>
export type Action = z.infer<typeof actionSchema>
export const API = '/api/dsh-365/calendar'
export const initialState: State = {
  calendars: [{ id: 'personal', name: '个人', color: DEFAULT_CALENDAR_COLOR, visible: true, kind: 'local' }],
  events: [], tasks: [], feeds: [],
}
