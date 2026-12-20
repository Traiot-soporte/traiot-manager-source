import type { CommunicationChannel, ScheduledCommunication } from '@/data/repository'
import type { CellValue, ColumnDef } from '@/schema'

interface EmailHrefOptions {
  readonly subject?: string
  readonly body?: string
}

export function callHref(value: string): string | undefined {
  const raw = value.trim()
  if (!/^\+?[\d\s().-]+$/.test(raw)) return undefined
  const digits = raw.replace(/\D/g, '')
  if (digits.length < 10 || digits.length > 15) return undefined
  return 'tel:' + (raw.startsWith('+') ? '+' : '') + digits
}

export function visitHref(value: string): string | undefined {
  const address = value.trim()
  if (address.length < 5 || address.length > 2000) return undefined
  if (/^https?:\/\//i.test(address)) {
    try {
      const url = new URL(address)
      return url.username || url.password ? undefined : url.href
    } catch { return undefined }
  }
  if (/^[a-z][a-z\d+.-]*:/i.test(address) || /^\/\//.test(address)) return undefined
  const href = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(address)
  return href.length <= 2048 ? href : undefined
}

export function emailHref(value: CellValue | undefined, options: EmailHrefOptions = {}): string | undefined {
  const emails = [...new Set(String(value ?? '')
    .split(/[,;\n]+/)
    .map((email) => email.trim())
    .filter(Boolean))]
  if (emails.length === 0 || emails.some((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return undefined
  const parameters: string[] = []
  if (options.subject) parameters.push('subject=' + encodeURIComponent(options.subject))
  if (options.body) parameters.push('body=' + encodeURIComponent(options.body))
  const query = parameters.join('&')
  return 'mailto:' + emails.join(',') + (query ? '?' + query : '')
}

export function normalizeWhatsAppPhone(value: CellValue | undefined): string | undefined {
  const raw = String(value ?? '').trim()
  const digits = raw.replace(/\D/g, '')
  if (digits.length < 10) return undefined
  if (raw.startsWith('+')) return digits
  if (digits.length === 10) return '52' + digits
  return digits
}

export function whatsappHref(value: CellValue | undefined, message = ''): string | undefined {
  const phone = normalizeWhatsAppPhone(value)
  if (!phone) return undefined
  const query = message.trim() ? '?text=' + encodeURIComponent(message.trim()) : ''
  return 'https://wa.me/' + phone + query
}

export function phoneHrefs(column: ColumnDef, value: CellValue | undefined): { readonly tel: string; readonly whatsapp: string } | undefined {
  if (column.type !== 'Phone' && !/TELEFONO|TELÉFONO|CELULAR|MOVIL|MÓVIL/i.test(column.name)) return undefined
  const phone = String(value ?? '').trim().replace(/[^\d+]/g, '')
  if (phone.replace(/\D/g, '').length < 7) return undefined
  const whatsapp = whatsappHref(value)
  return whatsapp ? { tel: 'tel:' + phone, whatsapp } : undefined
}

export function mapHref(column: ColumnDef, value: CellValue | undefined): string | undefined {
  if (column.type !== 'Address' && !/DIRECCION|DIRECCIÓN|DOMICILIO/i.test(column.name)) return undefined
  const address = String(value ?? '').trim()
  return address ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(address) : undefined
}

const agendaTimeZone = 'America/Mexico_City'

/** Actividades que se realizan (no se envían) y se cierran con "Confirmar realización". */
export function isTaskChannel(channel: CommunicationChannel): boolean {
  return channel === 'LLAMADA' || channel === 'VISITA' || channel === 'SEGUIMIENTO'
}

export function communicationChannelLabel(channel: CommunicationChannel): string {
  return {
    EMAIL: 'Correo',
    WHATSAPP: 'WhatsApp',
    LLAMADA: 'Llamada',
    VISITA: 'Visita',
    SEGUIMIENTO: 'Seguimiento',
  }[channel] ?? 'Actividad'
}

/** Ruta al perfil del prospecto o cliente al que pertenece la actividad. */
export function communicationProfilePath(
  communication: Pick<ScheduledCommunication, 'entityTable' | 'entityUuid'>,
): string | undefined {
  if (communication.entityTable !== 'CLIENTES' && communication.entityTable !== 'Gestion Clientes') return undefined
  if (!communication.entityUuid) return undefined
  return '/tablas/' + encodeURIComponent(communication.entityTable) + '/' + encodeURIComponent(communication.entityUuid)
}

export interface CommunicationDayGroup<T extends Pick<ScheduledCommunication, 'scheduledAt'>> {
  readonly key: string
  readonly label: string
  readonly overdue: boolean
  readonly items: readonly T[]
}

/**
 * Ordena por fecha y hora y agrupa por día de la Ciudad de México.
 * Lo que quedó antes de hoy se junta al inicio como "Atrasadas".
 */
export function groupCommunicationsByDay<T extends Pick<ScheduledCommunication, 'scheduledAt'>>(
  communications: readonly T[],
  referenceTime: number,
): readonly CommunicationDayGroup<T>[] {
  const today = agendaDateKey(new Date(referenceTime))
  const tomorrow = agendaDateKey(new Date(referenceTime + 24 * 60 * 60_000))
  const groups = new Map<string, { label: string; overdue: boolean; items: T[] }>()

  for (const item of [...communications].sort((left, right) => scheduledTime(left) - scheduledTime(right))) {
    const time = scheduledTime(item)
    const day = Number.isFinite(time) ? agendaDateKey(new Date(time)) : ''
    const key = !day ? 'sin-fecha' : day < today ? 'atrasadas' : day
    const label = key === 'sin-fecha' ? 'Sin fecha'
      : key === 'atrasadas' ? 'Atrasadas'
        : key === today ? 'Hoy'
          : key === tomorrow ? 'Mañana'
            : formatAgendaDay(new Date(time))
    const group = groups.get(key) ?? { label, overdue: key === 'atrasadas', items: [] }
    group.items.push(item)
    groups.set(key, group)
  }

  return [...groups.entries()]
    .sort(([left], [right]) => groupOrder(left) - groupOrder(right) || left.localeCompare(right))
    .map(([key, group]) => ({ key, ...group }))
}

function groupOrder(key: string): number {
  return key === 'atrasadas' ? 0 : key === 'sin-fecha' ? 2 : 1
}

function scheduledTime(item: Pick<ScheduledCommunication, 'scheduledAt'>): number {
  const time = new Date(item.scheduledAt).getTime()
  return Number.isFinite(time) ? time : Number.POSITIVE_INFINITY
}

export function agendaDateKey(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: agendaTimeZone }).formatToParts(date)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

function formatAgendaDay(date: Date): string {
  const text = new Intl.DateTimeFormat('es-MX', { weekday: 'long', day: 'numeric', month: 'long', timeZone: agendaTimeZone }).format(date)
  return text.charAt(0).toLocaleUpperCase('es-MX') + text.slice(1)
}
