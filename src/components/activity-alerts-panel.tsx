import { useQuery } from '@tanstack/react-query'
import { BellRing, ExternalLink, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'

import {
  ACTIVITY_ALERT_LEAD_MINUTES,
  pruneShownAlerts,
  selectActivityAlerts,
  type ActivityAlert,
} from '@/components/activity-alerts'
import { CommunicationChannelIcon } from '@/components/communication-channel-icon'
import { useRepository } from '@/data/use-repository'
import { communicationChannelLabel, communicationProfilePath } from '@/views/communication-utils'

const shownStorageKey = 'traiot-activity-alerts-shown'
const checkIntervalMs = 30_000

/**
 * Avisa de las actividades propias mientras TRAIOT está abierto o en segundo plano:
 * muestra un aviso dentro de la app y, si el dispositivo lo permite, una
 * notificación del sistema. Con la app cerrada no llegan avisos.
 */
export function ActivityAlerts() {
  const repository = useRepository()
  const communications = useQuery({
    queryKey: ['communications'],
    queryFn: () => repository.listCommunications(),
    refetchInterval: 60_000,
    staleTime: 0,
  })
  const [now, setNow] = useState(() => Date.now())
  const [visible, setVisible] = useState<readonly ActivityAlert[]>([])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), checkIntervalMs)
    const refresh = () => {
      if (document.visibilityState === 'visible') setNow(Date.now())
    }
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])

  useEffect(() => {
    if (!communications.data) return
    const shown = readShown(now)
    const alerts = selectActivityAlerts(communications.data, now, new Set(shown))
    if (alerts.length === 0) return

    writeShown([...shown, ...alerts.map((alert) => alert.key)])
    alerts.forEach(showSystemNotification)
    navigator.vibrate?.([200, 100, 200])
    // Una actividad muestra solo su aviso más reciente.
    queueMicrotask(() => setVisible((current) => [
      ...current.filter((item) => !alerts.some((alert) => alert.communication.communicationUuid === item.communication.communicationUuid)),
      ...alerts,
    ]))
  }, [communications.data, now])

  if (visible.length === 0) return null
  const dismiss = (key: string) => setVisible((current) => current.filter((item) => item.key !== key))

  return createPortal(
    <div aria-live="assertive" className="fixed inset-x-3 bottom-24 z-[120] flex flex-col items-end gap-2 sm:inset-x-auto sm:right-5 sm:w-96 lg:bottom-5">
      {visible.map((alert) => <AlertCard alert={alert} key={alert.key} onDismiss={() => dismiss(alert.key)} />)}
    </div>,
    document.body,
  )
}

function AlertCard({ alert, onDismiss }: { readonly alert: ActivityAlert; readonly onDismiss: () => void }) {
  const { communication } = alert
  const profilePath = communicationProfilePath(communication)
  return (
    <article className="w-full rounded-2xl border border-amber-300 bg-white p-4 shadow-2xl shadow-black/25" role="alert">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-amber-100 text-amber-800">
          <CommunicationChannelIcon channel={communication.channel} className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-black uppercase tracking-[0.16em] text-amber-700">{alertHeading(alert)}</p>
          <p className="mt-1 truncate text-sm font-black text-ink-950">{communicationChannelLabel(communication.channel)} · {communication.entityTitle || communication.recipient}</p>
          {communication.message && <p className="mt-1 line-clamp-2 text-xs font-semibold text-ink-800/60">{communication.message}</p>}
        </div>
        <button aria-label="Cerrar aviso" className="grid size-9 shrink-0 place-items-center rounded-lg text-ink-800/50 hover:bg-black/5" onClick={onDismiss} type="button"><X className="size-4" /></button>
      </div>
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        {profilePath && <Link className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-black/10 px-3 text-xs font-black text-ink-800 hover:bg-black/5" onClick={onDismiss} to={profilePath}><ExternalLink className="size-4" /> VER PERFIL</Link>}
        <Link className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-brand-500 px-3 text-xs font-black text-[#191919] hover:bg-brand-400" onClick={onDismiss} to="/comunicaciones"><BellRing className="size-4" /> ATENDER</Link>
      </div>
    </article>
  )
}

/** Botón para que cada persona permita las notificaciones en su dispositivo. */
export function NotificationPermissionButton() {
  const [permission, setPermission] = useState(() => typeof Notification === 'undefined' ? 'unsupported' : Notification.permission)

  if (permission === 'unsupported' || permission === 'granted') return null
  if (permission === 'denied') {
    return <p className="mt-2 text-center text-[10px] font-semibold text-ink-800/45">Las notificaciones están bloqueadas en este navegador; los avisos se mostrarán solo dentro de TRAIOT.</p>
  }

  return (
    <button
      className="mt-2 flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-brand-300 bg-white px-3 text-[11px] font-black text-brand-700 hover:bg-brand-50"
      onClick={() => {
        void Notification.requestPermission().then(setPermission, () => setPermission('denied'))
      }}
      type="button"
    >
      <BellRing className="size-4" /> ACTIVAR NOTIFICACIONES EN ESTE DISPOSITIVO
    </button>
  )
}

function alertHeading(alert: ActivityAlert): string {
  if (alert.stage === 'now') return 'Es hora de tu actividad'
  const time = new Intl.DateTimeFormat('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Mexico_City' })
    .format(new Date(alert.communication.scheduledAt))
  return `En menos de ${ACTIVITY_ALERT_LEAD_MINUTES} min · ${time}`
}

function showSystemNotification(alert: ActivityAlert) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  const { communication } = alert
  const title = alertHeading(alert)
  const path = communicationProfilePath(communication) ?? '/comunicaciones'
  const options: NotificationOptions = {
    body: `${communicationChannelLabel(communication.channel)} · ${communication.entityTitle || communication.recipient}`,
    data: { url: window.location.href.split('#')[0] + '#' + path },
    icon: 'pwa-192x192.png',
    tag: alert.key,
  }

  const fallback = () => {
    try {
      new Notification(title, options)
    } catch {
      // Algunos navegadores móviles solo permiten notificar desde el service worker.
    }
  }

  if (!('serviceWorker' in navigator)) {
    fallback()
    return
  }
  void navigator.serviceWorker.getRegistration().then(
    (registration) => registration ? registration.showNotification(title, options) : fallback(),
    fallback,
  )
}

function readShown(now: number): readonly string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(shownStorageKey) ?? '[]')
    return Array.isArray(parsed) ? pruneShownAlerts(parsed.map(String), now) : []
  } catch {
    return []
  }
}

function writeShown(keys: readonly string[]) {
  try {
    window.localStorage.setItem(shownStorageKey, JSON.stringify(keys))
  } catch {
    // Sin almacenamiento local se puede repetir un aviso al recargar.
  }
}
