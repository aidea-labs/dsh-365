/** 日历分类色，以及与之搭配的浅色日程背景、深色文字。 */
export const CALENDAR_PALETTE = [
  { name: '蓝色', color: '#0088ff', background: '#ddeeff', text: '#0759a6' },
  { name: '绿色', color: '#34c759', background: '#e1f7e7', text: '#17652d' },
  { name: '红色', color: '#ff383c', background: '#ffe3e4', text: '#a91d27' },
  { name: '橙色', color: '#ff8d28', background: '#ffebd8', text: '#934609' },
  { name: '黄色', color: '#ffcc00', background: '#fff3c4', text: '#795b00' },
  { name: '紫色', color: '#cb30e0', background: '#f5e0fa', text: '#81249b' },
  { name: '棕色', color: '#ac7f5e', background: '#f1e7df', text: '#795237' },
  { name: '青绿', color: '#00c8b3', background: '#daf7f1', text: '#006c60' },
  { name: '靛蓝', color: '#6155f5', background: '#e9e6ff', text: '#4234ad' },
  { name: '粉色', color: '#ff2d55', background: '#ffe1e9', text: '#a82143' },
] as const

export const DEFAULT_CALENDAR_COLOR = CALENDAR_PALETTE[0].color

/** 旧版默认蓝色作为新版蓝色的显示别名，使已有日历立即应用新主题。 */
export function calendarColor(value: string): string {
  return value.toLowerCase() === '#577bb5' ? DEFAULT_CALENDAR_COLOR : value.toLowerCase()
}

export function nextCalendarColor(colors: string[]): string {
  const used = new Set(colors.map(calendarColor))
  return CALENDAR_PALETTE.find(item => !used.has(item.color))?.color ?? DEFAULT_CALENDAR_COLOR
}
