import { describe, expect, it } from 'vitest'

import type { CalendarCommunication, CompanyMeeting } from '@/data/repository'
import { groupCalendarItemsByDay } from '@/views/crm-calendar-items'

describe('calendario del CRM', () => {
  it('coloca actividades, reuniones y seguimientos en su día ordenados por hora', () => {
    const activity = (uuid: string, scheduledAt: string): CalendarCommunication => ({
      communicationUuid: uuid,
      entityTable: 'Gestion Clientes',
      entityUuid: 'c-' + uuid,
      entityTitle: 'Empresa',
      channel: 'SEGUIMIENTO',
      scheduledAt,
      status: 'PROGRAMADO',
      ownerUuid: 'u1',
      ownerName: 'Ana',
    })
    const meeting = { meetingUuid: 'm1', startAt: '2026-12-20T16:00:00.000Z' } as CompanyMeeting
    const grouped = groupCalendarItemsByDay(
      [{ _uuid: 'r1', Creado: '2026-12-20T14:00:00.000Z' }],
      [meeting],
      [activity('late', '2026-12-20T23:30:00.000Z'), activity('early', '2026-12-20T15:00:00.000Z'), activity('other', '2026-12-22T15:00:00.000Z')],
    )

    // 23:30 UTC sigue siendo el 20 de diciembre en Ciudad de México.
    expect(grouped.get('2026-12-20')?.map((item) => item.key)).toEqual(['row-r1', 'activity-early', 'meeting-m1', 'activity-late'])
    expect(grouped.get('2026-12-22')?.map((item) => item.key)).toEqual(['activity-other'])
  })
})
