import type { CalendarCommunication, CompanyMeeting } from '@/data/repository'
import type { RowData } from '@/schema'

export type CalendarDayItem =
  | { readonly kind: 'meeting'; readonly key: string; readonly time: number; readonly meeting: CompanyMeeting }
  | { readonly kind: 'activity'; readonly key: string; readonly time: number; readonly activity: CalendarCommunication }
  | { readonly kind: 'row'; readonly key: string; readonly time: number; readonly row: RowData }

/** Junta seguimientos, reuniones y actividades por día y los ordena por hora. */
export function groupCalendarItemsByDay(
  rows: readonly RowData[],
  meetings: readonly CompanyMeeting[],
  activities: readonly CalendarCommunication[],
): Map<string, CalendarDayItem[]> {
  const grouped = new Map<string, CalendarDayItem[]>()
  const add = (dayKey: string | undefined, item: CalendarDayItem) => {
    if (dayKey) grouped.set(dayKey, [...(grouped.get(dayKey) ?? []), item])
  }
  for (const row of rows) {
    const value = row.Creado ?? row['Última actualización en'] ?? row._updatedAt
    add(eventDateKey(value), { kind: 'row', key: 'row-' + String(row._uuid), time: timeOf(value), row })
  }
  for (const meeting of meetings) {
    add(meetingDateKey(meeting.startAt), { kind: 'meeting', key: 'meeting-' + meeting.meetingUuid, time: timeOf(meeting.startAt), meeting })
  }
  for (const activity of activities) {
    add(meetingDateKey(activity.scheduledAt), { kind: 'activity', key: 'activity-' + activity.communicationUuid, time: timeOf(activity.scheduledAt), activity })
  }
  for (const items of grouped.values()) items.sort((left, right) => left.time - right.time)
  return grouped
}

function timeOf(value: unknown): number {
  const time = typeof value === 'string' || value instanceof Date ? new Date(value).getTime() : Number.NaN
  return Number.isFinite(time) ? time : Number.MAX_SAFE_INTEGER
}

function meetingDateKey(value: string): string | undefined {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return undefined
  return mexicoDateKey(date)
}

function eventDateKey(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : mexicoDateKey(date)
}

export function mexicoDateKey(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'America/Mexico_City' }).formatToParts(date)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}
