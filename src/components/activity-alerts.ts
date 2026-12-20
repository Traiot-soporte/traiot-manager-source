import type { ScheduledCommunication } from '@/data/repository'

/** Minutos antes de la actividad en que se avisa por primera vez. */
export const ACTIVITY_ALERT_LEAD_MINUTES = 15
/** Una actividad vencida deja de alertar después de este tiempo; queda en la campana. */
export const ACTIVITY_ALERT_GRACE_MINUTES = 60

export type ActivityAlertStage = 'soon' | 'now'

export interface ActivityAlert {
  readonly key: string
  readonly stage: ActivityAlertStage
  readonly communication: ScheduledCommunication
}

/**
 * Devuelve los avisos que corresponden en este momento y que aún no se han mostrado.
 * Cada actividad avisa dos veces: 15 minutos antes y a la hora programada.
 */
export function selectActivityAlerts(
  communications: readonly ScheduledCommunication[],
  now: number,
  shown: ReadonlySet<string>,
): readonly ActivityAlert[] {
  const alerts: ActivityAlert[] = []

  for (const communication of communications) {
    if (communication.status !== 'PROGRAMADO' && communication.status !== 'ABIERTO') continue
    const time = new Date(communication.scheduledAt).getTime()
    if (!Number.isFinite(time)) continue

    const stage: ActivityAlertStage | undefined = time <= now
      ? now - time <= ACTIVITY_ALERT_GRACE_MINUTES * 60_000 ? 'now' : undefined
      : time - now <= ACTIVITY_ALERT_LEAD_MINUTES * 60_000 ? 'soon' : undefined
    if (!stage) continue

    const key = activityAlertKey(communication, stage)
    if (!shown.has(key)) alerts.push({ key, stage, communication })
  }

  return alerts.sort((left, right) => left.communication.scheduledAt.localeCompare(right.communication.scheduledAt))
}

export function activityAlertKey(communication: ScheduledCommunication, stage: ActivityAlertStage): string {
  return `${communication.communicationUuid}|${communication.scheduledAt}|${stage}`
}

/** Descarta las marcas de avisos cuya actividad ya pasó hace más de dos días. */
export function pruneShownAlerts(keys: readonly string[], now: number): readonly string[] {
  return keys.filter((key) => {
    const time = new Date(key.split('|')[1] ?? '').getTime()
    return Number.isFinite(time) && now - time < 2 * 24 * 60 * 60_000
  })
}
