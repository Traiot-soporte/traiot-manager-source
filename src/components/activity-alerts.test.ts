import { describe, expect, it } from 'vitest'

import { activityAlertKey, pruneShownAlerts, selectActivityAlerts } from '@/components/activity-alerts'
import type { ScheduledCommunication } from '@/data/repository'

const now = new Date('2026-12-19T18:00:00.000Z').getTime()

function activity(uuid: string, minutesFromNow: number, status: ScheduledCommunication['status'] = 'PROGRAMADO'): ScheduledCommunication {
  return {
    communicationUuid: uuid,
    entityTable: 'Gestion Clientes',
    entityUuid: 'contact-' + uuid,
    entityTitle: 'Empresa ' + uuid,
    channel: 'LLAMADA',
    recipient: '8112345678',
    subject: '',
    message: 'Llamar',
    scheduledAt: new Date(now + minutesFromNow * 60_000).toISOString(),
    status,
    createdAt: '',
    openedAt: '',
    sentAt: '',
    cancelledAt: '',
  }
}

describe('avisos de actividades', () => {
  it('avisa 15 minutos antes y a la hora, sin repetir lo ya mostrado', () => {
    const soon = activity('a', 10)
    const current = activity('b', -5)
    const later = activity('c', 40)
    const alerts = selectActivityAlerts([later, current, soon], now, new Set())

    expect(alerts.map((alert) => [alert.communication.communicationUuid, alert.stage])).toEqual([
      ['b', 'now'],
      ['a', 'soon'],
    ])
    expect(selectActivityAlerts([soon], now, new Set([activityAlertKey(soon, 'soon')]))).toEqual([])
  })

  it('ignora actividades cerradas o vencidas hace más de una hora', () => {
    expect(selectActivityAlerts([
      activity('a', 5, 'REALIZADO'),
      activity('b', 5, 'CANCELADO'),
      activity('c', -90),
    ], now, new Set())).toEqual([])
  })

  it('vuelve a avisar si la actividad se reprograma', () => {
    const original = activity('a', 5)
    const moved = { ...original, scheduledAt: new Date(now + 10 * 60_000).toISOString() }
    expect(selectActivityAlerts([moved], now, new Set([activityAlertKey(original, 'soon')]))).toHaveLength(1)
  })

  it('olvida las marcas de actividades de hace más de dos días', () => {
    const recent = activityAlertKey(activity('a', -60), 'now')
    const old = activityAlertKey(activity('b', -3 * 24 * 60), 'now')
    expect(pruneShownAlerts([recent, old, 'basura'], now)).toEqual([recent])
  })
})
