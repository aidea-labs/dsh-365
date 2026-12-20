/** 一个领域记录持久化整份日历状态，使级联删除、缓存更新与日历变更原子生效。 */
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import { initialState, stateSchema, type State } from './shared/model.js'

export const spec = defineDomain({
  name: 'dsh_365',
  version: 1,
  tables: { state: domainTable(stateSchema) },
})
export class CalendarStorage {
  constructor(private readonly domain: Domain<typeof spec>) {}
  get(): State { return this.domain.table('state').get('main') ?? initialState }
  async init(): Promise<void> {
    if (!this.domain.table('state').get('main')) await this.domain.table('state').put('main', initialState)
  }
  async update(fn: (value: State) => State): Promise<State> {
    return this.domain.table('state').update('main', value => stateSchema.parse(fn(value)))
  }
  close() { return this.domain.close() }
}
