import { useQuery } from '@tanstack/react-query'
import { Building2, CalendarDays, ChevronLeft, ChevronRight, UserRound, Video } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'

import { CommunicationChannelIcon } from '@/components/communication-channel-icon'
import { useRepository } from '@/data/use-repository'
import type { CalendarCommunication, CompanyMeeting } from '@/data/repository'
import { cn } from '@/lib/utils'
import type { RowData } from '@/schema'
import { crmResponsibles } from '@/schema/catalogs'
import { communicationChannelLabel, communicationProfilePath } from '@/views/communication-utils'
import { groupCalendarItemsByDay, mexicoDateKey, type CalendarDayItem } from '@/views/crm-calendar-items'
import type { CollectionViewProps } from '@/views/types'

type CalendarScope = 'personal' | 'company'

const weekDays = ['LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB', 'DOM'] as const
const responsibleColors = [
  { background: '#fee2e2', border: '#f97360', text: '#9f2d1f' },
  { background: '#dbeafe', border: '#60a5fa', text: '#1e40af' },
  { background: '#dcfce7', border: '#4ade80', text: '#166534' },
  { background: '#fef3c7', border: '#fbbf24', text: '#92400e' },
  { background: '#ede9fe', border: '#a78bfa', text: '#5b21b6' },
  { background: '#cffafe', border: '#22d3ee', text: '#155e75' },
  { background: '#fce7f3', border: '#f472b6', text: '#9d174d' },
  { background: '#ecfccb', border: '#84cc16', text: '#3f6212' },
  { background: '#e0e7ff', border: '#818cf8', text: '#3730a3' },
  { background: '#ccfbf1', border: '#2dd4bf', text: '#115e59' },
  { background: '#ffedd5', border: '#fb923c', text: '#9a3412' },
  { background: '#fae8ff', border: '#d946ef', text: '#86198f' },
] as const
const unassignedColor = { background: '#f1f5f9', border: '#64748b', text: '#334155' } as const

export function CrmCalendarView({ basePath, rows }: CollectionViewProps) {
  const repository = useRepository()
  const currentUser = useQuery({ queryKey: ['current-user'], queryFn: () => repository.getCurrentUser() })
  const meetings = useQuery({
    queryKey: ['company-meetings'],
    queryFn: () => repository.listCompanyMeetings(),
    staleTime: 30_000,
  })
  const [scope, setScope] = useState<CalendarScope>('personal')
  const [month, setMonth] = useState(() => mexicoCurrentMonth())
  const [selectedDay, setSelectedDay] = useState(() => mexicoDateKey(new Date()))
  const currentUserUuid = currentUser.data?.userUuid ?? ''
  const myActivities = useQuery({
    queryKey: ['communications'],
    queryFn: () => repository.listCommunications(),
    refetchInterval: 60_000,
    staleTime: 0,
  })
  const teamActivities = useQuery({
    queryKey: ['calendar-communications'],
    queryFn: () => repository.listCalendarCommunications(),
    enabled: scope === 'company',
    refetchInterval: 60_000,
    staleTime: 30_000,
  })
  const activities = useMemo<readonly CalendarCommunication[]>(
    () => scope === 'company'
      ? teamActivities.data ?? []
      : (myActivities.data ?? [])
        .filter((item) => item.status !== 'CANCELADO' && item.entityTable !== 'Reuniones')
        .map((item) => ({
          communicationUuid: item.communicationUuid,
          entityTable: item.entityTable,
          entityUuid: item.entityUuid,
          entityTitle: item.entityTitle,
          channel: item.channel,
          scheduledAt: item.scheduledAt,
          status: item.status,
          ownerUuid: currentUserUuid,
          ownerName: currentUser.data?.name ?? '',
        })),
    [currentUser.data?.name, currentUserUuid, myActivities.data, scope, teamActivities.data],
  )
  const visibleRows = useMemo(
    () => scope === 'company'
      ? rows.filter((row) => calendarScope(row) === 'Empresarial')
      : rows.filter((row) => calendarScope(row) === 'Personal' && row._calendarOwnerUuid === currentUserUuid),
    [currentUserUuid, rows, scope],
  )
  const companyMeetings = useMemo(
    () => scope === 'company' ? meetings.data ?? [] : [],
    [meetings.data, scope],
  )
  const itemsByDay = useMemo(
    () => groupCalendarItemsByDay(visibleRows, companyMeetings, activities),
    [activities, companyMeetings, visibleRows],
  )
  const referenceTime = scope === 'company' ? teamActivities.dataUpdatedAt : myActivities.dataUpdatedAt
  const visibleCount = visibleRows.length + companyMeetings.length + activities.length
  const selectedItems = itemsByDay.get(selectedDay) ?? []
  const calendarDays = buildMonthCells(month)
  const today = mexicoDateKey(new Date())
  const responsibles = useMemo(() => uniqueResponsibles(visibleRows), [visibleRows])
  const colorByResponsible = useMemo(() => assignResponsibleColors(responsibles), [responsibles])

  const moveMonth = (offset: number) => setMonth((current) => new Date(current.getFullYear(), current.getMonth() + offset, 1, 12))

  return (
    <div className="space-y-4">
      <section className="flex flex-col gap-4 rounded-2xl border border-black/5 bg-white p-4 shadow-sm lg:flex-row lg:items-center lg:justify-between">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[0.18em] text-brand-600">Agenda CRM</p>
          <h2 className="mt-1 text-lg font-black text-ink-950">CALENDARIO DE SEGUIMIENTOS</h2>
          <p className="mt-1 text-xs text-ink-800/50">El color identifica al responsable de cada evento.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start">
          <div className="inline-flex rounded-xl border border-black/5 bg-[#f7f3f1] p-1">
            <ScopeButton active={scope === 'personal'} icon={UserRound} label="MI CALENDARIO" onClick={() => setScope('personal')} />
            <ScopeButton active={scope === 'company'} icon={Building2} label="EMPRESARIAL" onClick={() => setScope('company')} />
          </div>
        </div>
      </section>

      <section className="overflow-hidden rounded-2xl border border-black/5 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-black/5 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <button aria-label="Mes anterior" className="grid size-10 place-items-center rounded-xl border border-black/5 hover:bg-brand-50" onClick={() => moveMonth(-1)} type="button"><ChevronLeft className="size-4" /></button>
            <h3 className="min-w-48 text-center text-base font-black capitalize text-ink-950">{formatMonth(month)}</h3>
            <button aria-label="Mes siguiente" className="grid size-10 place-items-center rounded-xl border border-black/5 hover:bg-brand-50" onClick={() => moveMonth(1)} type="button"><ChevronRight className="size-4" /></button>
            <button className="ml-1 min-h-10 rounded-xl px-3 text-xs font-black text-brand-700 hover:bg-brand-50" onClick={() => setMonth(mexicoCurrentMonth())} type="button">HOY</button>
          </div>
          <span className="text-xs font-bold text-ink-800/45">{visibleCount} evento{visibleCount === 1 ? '' : 's'} visibles</span>
        </div>

        <div className="overflow-x-auto">
          <div className="min-w-[900px]">
            <div className="grid grid-cols-7 border-b border-black/5 bg-ink-950 text-white">
              {weekDays.map((day) => <div className="px-3 py-2 text-center text-[10px] font-black tracking-wide" key={day}>{day}</div>)}
            </div>
            <div className="grid grid-cols-7">
              {calendarDays.map((day, index) => {
                if (!day) return <div className="min-h-32 border-b border-r border-black/5 bg-black/[0.015]" key={'blank-' + index} />
                const dayItems = itemsByDay.get(day.key) ?? []
                return (
                  <div className={cn('min-h-32 border-b border-r border-black/5 p-2', day.key === today && 'bg-brand-50/60', day.key === selectedDay && 'ring-2 ring-inset ring-brand-400')} key={day.key}>
                    <button aria-label={'Ver agenda del día ' + day.number} className="mb-2 flex w-full items-center justify-between rounded-lg hover:bg-black/5" onClick={() => setSelectedDay(day.key)} type="button">
                      <span className={cn('grid size-7 place-items-center rounded-full text-xs font-black', day.key === today ? 'bg-brand-500 text-[#191919]' : 'text-ink-800/55')}>{day.number}</span>
                      {dayItems.length > 0 && <span className="pr-1 text-[10px] font-black text-ink-800/30">{dayItems.length}</span>}
                    </button>
                    <div className="space-y-1.5">
                      {dayItems.slice(0, 3).map((item) => <CalendarItem basePath={basePath} colorByResponsible={colorByResponsible} item={item} key={item.key} referenceTime={referenceTime} showOwner={scope === 'company'} />)}
                      {dayItems.length > 3 && <button className="px-1 text-[10px] font-black text-brand-700 hover:underline" onClick={() => setSelectedDay(day.key)} type="button">+{dayItems.length - 3} más</button>}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-black/5 bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center gap-2">
          <CalendarDays className="size-4 text-brand-600" />
          <h3 className="text-sm font-black text-ink-950">Agenda del {formatDayTitle(selectedDay)}</h3>
          <span className="rounded-full bg-black/5 px-2 py-0.5 text-[10px] font-black text-ink-800/55">{selectedItems.length}</span>
        </div>
        {selectedItems.length === 0
          ? <p className="text-sm font-semibold text-ink-800/45">Sin actividades para este día.</p>
          : <ol className="space-y-2">
            {selectedItems.map((item) => <li key={item.key}><CalendarItem basePath={basePath} colorByResponsible={colorByResponsible} detailed item={item} referenceTime={referenceTime} showOwner={scope === 'company'} /></li>)}
          </ol>}
      </section>

      {scope === 'company' && teamActivities.isError && (
        <p className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-bold text-red-700">No fue posible consultar las actividades del equipo.</p>
      )}

      {scope === 'company' && meetings.isError && (
        <p className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm font-bold text-red-700">No fue posible consultar las reuniones empresariales.</p>
      )}

      {scope === 'personal' && !currentUser.isPending && visibleRows.length === 0 && activities.length === 0 && (
        <p className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm font-bold text-amber-900">Tu calendario personal no tiene eventos registrados.</p>
      )}

      <section className="flex flex-wrap items-center gap-2 rounded-2xl border border-black/5 bg-white p-4 shadow-sm">
        <span className="mr-2 text-[10px] font-black uppercase tracking-wide text-ink-800/40">Responsables</span>
        {responsibles.length > 0 ? responsibles.map((responsible) => {
          const color = colorForResponsible(responsible, colorByResponsible)
          return <span className="inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[11px] font-black" key={responsible} style={{ backgroundColor: color.background, color: color.text }}><span className="size-2 rounded-full" style={{ backgroundColor: color.border }} />{responsible}</span>
        }) : <span className="text-xs font-semibold text-ink-800/35">Sin responsables visibles.</span>}
      </section>
    </div>
  )
}

function CalendarItem({ basePath, colorByResponsible, detailed = false, item, referenceTime, showOwner }: {
  readonly basePath: string
  readonly colorByResponsible: ReadonlyMap<string, ResponsibleColor>
  readonly detailed?: boolean
  readonly item: CalendarDayItem
  readonly referenceTime: number
  readonly showOwner: boolean
}) {
  if (item.kind === 'meeting') return <MeetingCalendarEvent detailed={detailed} meeting={item.meeting} />
  if (item.kind === 'activity') return <ActivityCalendarEvent activity={item.activity} detailed={detailed} referenceTime={referenceTime} showOwner={showOwner} />
  return <CalendarEvent basePath={basePath} colorByResponsible={colorByResponsible} detailed={detailed} row={item.row} />
}

function ActivityCalendarEvent({ activity, detailed, referenceTime, showOwner }: { readonly activity: CalendarCommunication; readonly detailed: boolean; readonly referenceTime: number; readonly showOwner: boolean }) {
  const done = activity.status === 'REALIZADO' || activity.status === 'ENVIADO'
  const overdue = !done && referenceTime > 0 && new Date(activity.scheduledAt).getTime() < referenceTime
  const path = communicationProfilePath(activity)
  const className = cn(
    'block rounded-md border-l-[3px] px-2 py-1.5 font-black transition hover:brightness-95',
    detailed ? 'text-xs leading-5' : 'text-[10px] leading-4',
    done ? 'border-emerald-500 bg-emerald-50 text-emerald-900' : overdue ? 'border-red-500 bg-red-50 text-red-900' : 'border-amber-500 bg-amber-50 text-amber-900',
  )
  const content = <>
    <span className="flex items-center gap-1 truncate"><CommunicationChannelIcon channel={activity.channel} className="size-3 shrink-0" /> {formatMeetingTime(activity.scheduledAt)} · {communicationChannelLabel(activity.channel)}</span>
    <span className="block truncate font-semibold opacity-80">{activity.entityTitle || 'Sin registro'}{showOwner && activity.ownerName ? ' · ' + activity.ownerName : ''}{detailed && done ? ' · Realizada' : ''}</span>
  </>
  const title = communicationChannelLabel(activity.channel) + ' · ' + activity.entityTitle
  return path
    ? <Link className={className} title={title} to={path}>{content}</Link>
    : <span className={className} title={title}>{content}</span>
}

function MeetingCalendarEvent({ detailed = false, meeting }: { readonly detailed?: boolean; readonly meeting: CompanyMeeting }) {
  return (
    <a
      className={cn('block rounded-md border-l-[3px] border-sky-500 bg-sky-50 px-2 py-1.5 font-black text-sky-900 transition hover:bg-sky-100', detailed ? 'text-xs leading-5' : 'text-[10px] leading-4')}
      href={meeting.meetUrl}
      rel="noopener noreferrer"
      target="_blank"
      title={`${meeting.title} · ${formatMeetingTime(meeting.startAt)}`}
    >
      <span className="flex items-center gap-1 truncate"><Video className="size-3 shrink-0" /> {meeting.title}</span>
      <span className="block truncate font-semibold opacity-70">{formatMeetingTime(meeting.startAt)} · {meeting.participants.length} invitados</span>
    </a>
  )
}

function ScopeButton({ active, icon: Icon, label, onClick }: { readonly active: boolean; readonly icon: typeof UserRound; readonly label: string; readonly onClick: () => void }) {
  return <button className={cn('inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-[11px] font-black transition', active ? 'bg-ink-950 text-white' : 'text-ink-800/50 hover:bg-white')} onClick={onClick} type="button"><Icon className="size-4" />{label}</button>
}

function CalendarEvent({ basePath, colorByResponsible, detailed = false, row }: { readonly basePath: string; readonly colorByResponsible: ReadonlyMap<string, ResponsibleColor>; readonly detailed?: boolean; readonly row: RowData }) {
  const responsible = responsibleName(row)
  const primaryResponsible = responsibleNames(row)[0] ?? 'Sin responsable'
  const color = colorForResponsible(primaryResponsible, colorByResponsible)
  const action = String(row['Tipo de Contacto'] ?? row.Accion ?? 'Seguimiento')
  return (
    <Link className={cn('block truncate rounded-md border-l-[3px] px-2 py-1.5 font-black transition hover:brightness-95', detailed ? 'text-xs leading-5' : 'text-[10px] leading-4')} style={{ backgroundColor: color.background, borderLeftColor: color.border, color: color.text }} title={`${action} · ${responsible}`} to={basePath + '/' + encodeURIComponent(String(row._uuid))}>
      {action}
      <span className="block truncate font-semibold opacity-70">{responsible}</span>
    </Link>
  )
}

function formatMeetingTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Hora pendiente'
  return new Intl.DateTimeFormat('es-MX', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Mexico_City',
  }).format(date)
}

function buildMonthCells(month: Date): readonly ({ key: string; number: number } | null)[] {
  const year = month.getFullYear()
  const monthIndex = month.getMonth()
  const leading = (new Date(year, monthIndex, 1, 12).getDay() + 6) % 7
  const daysInMonth = new Date(year, monthIndex + 1, 0, 12).getDate()
  const cellCount = Math.max(35, Math.ceil((leading + daysInMonth) / 7) * 7)
  return Array.from({ length: cellCount }, (_, index) => {
    const number = index - leading + 1
    if (number < 1 || number > daysInMonth) return null
    return { key: `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(number).padStart(2, '0')}`, number }
  })
}

function responsibleName(row: RowData): string {
  return responsibleNames(row).join(' / ') || 'Sin responsable'
}

function responsibleNames(row: RowData): readonly string[] {
  const rawValues = Array.isArray(row.Responsable)
    ? row.Responsable.map(String)
    : String(row.Responsable ?? '').split(/\s*(?:,|\/)\s*/)

  return [...new Set(rawValues.map((value) => {
    const normalized = normalizeName(value)
    return crmResponsibles.find((responsible) => normalizeName(responsible) === normalized) ?? value.trim()
  }).filter(Boolean))]
}

function calendarScope(row: RowData): 'Personal' | 'Empresarial' {
  return normalizeName(row.Calendario) === 'PERSONAL' ? 'Personal' : 'Empresarial'
}

function normalizeName(value: unknown): string {
  return typeof value === 'string'
    ? value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase()
    : ''
}

type ResponsibleColor = (typeof responsibleColors)[number] | typeof unassignedColor

function uniqueResponsibles(rows: readonly RowData[]): readonly string[] {
  const labels = new Map<string, string>()
  for (const row of rows) {
    const names = responsibleNames(row)
    for (const label of names.length > 0 ? names : ['Sin responsable']) {
      const key = normalizeName(label)
      if (!labels.has(key)) labels.set(key, label)
    }
  }
  return [...labels.values()].sort((left, right) => left.localeCompare(right, 'es-MX'))
}

function assignResponsibleColors(responsibles: readonly string[]): ReadonlyMap<string, ResponsibleColor> {
  const assignments = new Map<string, ResponsibleColor>()
  const usedIndexes = new Set<number>()

  for (const responsible of responsibles) {
    const key = normalizeName(responsible)
    if (key === 'SIN RESPONSABLE') {
      assignments.set(key, unassignedColor)
      continue
    }

    let index = stableColorIndex(key)
    for (let offset = 0; offset < responsibleColors.length; offset += 1) {
      const candidate = (index + offset) % responsibleColors.length
      if (!usedIndexes.has(candidate)) {
        index = candidate
        break
      }
    }
    usedIndexes.add(index)
    assignments.set(key, responsibleColors[index]!)
  }

  return assignments
}

function stableColorIndex(value: string): number {
  let hash = 0
  for (const character of value) hash = ((hash << 5) - hash + character.charCodeAt(0)) | 0
  return Math.abs(hash) % responsibleColors.length
}

function colorForResponsible(responsible: string, assignments: ReadonlyMap<string, ResponsibleColor>): ResponsibleColor {
  return assignments.get(normalizeName(responsible)) ?? unassignedColor
}

function mexicoCurrentMonth(): Date {
  const parts = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'numeric', timeZone: 'America/Mexico_City' }).formatToParts(new Date())
  const year = Number(parts.find((part) => part.type === 'year')?.value)
  const month = Number(parts.find((part) => part.type === 'month')?.value)
  return new Date(year, month - 1, 1, 12)
}

function formatDayTitle(dayKey: string): string {
  const [year, month, day] = dayKey.split('-').map(Number)
  if (!year || !month || !day) return 'día'
  return new Intl.DateTimeFormat('es-MX', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(year, month - 1, day, 12))
}

function formatMonth(month: Date): string {
  return new Intl.DateTimeFormat('es-MX', { month: 'long', year: 'numeric', timeZone: 'America/Mexico_City' }).format(month)
}
