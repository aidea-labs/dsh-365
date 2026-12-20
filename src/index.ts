import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import { CalendarStorage, spec } from './storage.js'
import { CalendarService } from './calendar/service.js'
import { API, rangeSchema, actionSchema } from './shared/model.js'

export const name = 'dsh-365'
export const inject = ['storageDomain', 'connection']
const userErrors = new Set(['invalid_url','invalid_feed','calendar_share_page','feed_too_large','duplicate_feed','refresh_failed','calendar_missing','last_calendar','read_only'])

export async function apply(ctx: Context) {
  const storage = new CalendarStorage(await ctx.storageDomain.open(spec))
  try { await storage.init() } catch (error) { await storage.close(); throw error }
  const service = new CalendarService(storage, ctx.logger)
  ctx.effect(() => async () => { await service.close(); await storage.close(); ctx.logger.info('[dsh-365] Closed') })
  ctx.effect(() => ctx.connection.fetch.register({
    path: API, methods: ['GET', 'POST'], requestBody: 'buffered',
    async fetch(request) {
      try {
        if (request.method === 'POST') {
          const action = actionSchema.safeParse(await request.json())
          if (!action.success) return Response.json({ error: 'invalid_input' }, { status: 400 })
          await service.mutate(action.data)
          return Response.json({ ok: true })
        }
        const url = new URL(request.url)
        const range = rangeSchema.safeParse({ start: url.searchParams.get('start'), end: url.searchParams.get('end') })
        if (!range.success) return Response.json({ error: 'invalid_input' }, { status: 400 })
        return Response.json(service.view(range.data), { headers: { 'Cache-Control': 'no-store' } })
      } catch (error) {
        const code = error instanceof Error && userErrors.has(error.message) ? error.message : 'operation_failed'
        ctx.logger.warn('[dsh-365] Calendar request failed: ' + code)
        return Response.json({ error: code }, { status: code === 'operation_failed' ? 500 : 400 })
      }
    },
  }))
  ctx.logger.info('[dsh-365] Started')
}
