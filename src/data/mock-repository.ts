import { getTableDefinition, tableDefinitions } from '@/schema'
import type { FormulaContext, RowData, TableSummary, UserContext } from '@/schema'
import { mockRows } from '@/data/mock-data'
import { appendCrmCommentHistory, hasCrmCommentHistory } from '@/lib/crm-comments'
import { isTaskChannel } from '@/views/communication-utils'
import type {
  AuthAdminStatus,
  AuthSecurityUser,
  AuthStatus,
  CalendarCommunication,
  ChangePasswordInput,
  CompanyMeeting,
  CreateCompanyMeetingInput,
  CreateCompanyMeetingResult,
  CommunicationStatus,
  CreateCommunicationInput,
  DashboardOverview,
  CreateRowInput,
  DeleteRowInput,
  LoginInput,
  MeetingParticipant,
  Repository,
  ScheduledCommunication,
  TelegramLinkStart,
  TelegramLinkStatus,
  UpdateRowInput,
} from '@/data/repository'

/* eslint-disable @typescript-eslint/require-await -- La implementación mock conserva el contrato asíncrono del Repository real. */

const mockUser: UserContext = {
  userUuid: 'mock-user-001',
  email: 'manuel@traiot.mx',
  role: 'ADMIN',
  permissions: new Set(['*']),
}

function copyRow(row: RowData): RowData {
  return { ...row }
}

export class MockRepository implements Repository {
  readonly source = 'mock' as const
  readonly sourceLabel = 'Demostración'
  readonly writable = true
  readonly #tables = new Map<string, Map<string, RowData>>()
  readonly #communications = new Map<string, ScheduledCommunication>()
  readonly #meetings = new Map<string, CompanyMeeting>()
  readonly #now: () => Date
  readonly #createUuid: () => string

  constructor(
    seed: Readonly<Record<string, readonly RowData[]>> = mockRows,
    now: () => Date = () => new Date(),
    createUuid: () => string = () => globalThis.crypto.randomUUID(),
  ) {
    this.#now = now
    this.#createUuid = createUuid

    for (const table of tableDefinitions) {
      const rows = seed[table.name] ?? []
      this.#tables.set(
        table.name,
        new Map(
          rows.map((row) => {
            const uuid = row._uuid
            if (typeof uuid !== 'string') {
              throw new Error('La fila mock de ' + table.name + ' no tiene _uuid.')
            }
            return [uuid, copyRow(row)]
          }),
        ),
      )
    }
  }

  #telegramLinkPending = false
  #telegramLinked = false

  async getTelegramStatus(): Promise<TelegramLinkStatus> {
    return { configured: true, linked: this.#telegramLinked, botUsername: 'TraiotDemoBot' }
  }

  async startTelegramLink(): Promise<TelegramLinkStart> {
    this.#telegramLinkPending = true
    return {
      url: 'https://t.me/TraiotDemoBot?start=demo',
      expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
    }
  }

  async checkTelegramLink(): Promise<TelegramLinkStatus> {
    // En la demostracion, verificar equivale a haber presionado Iniciar en el bot.
    if (this.#telegramLinkPending) this.#telegramLinked = true
    this.#telegramLinkPending = false
    return await this.getTelegramStatus()
  }

  async unlinkTelegram(): Promise<TelegramLinkStatus> {
    this.#telegramLinked = false
    return await this.getTelegramStatus()
  }

  async getCurrentUser(): Promise<UserContext> {
    return mockUser
  }

  async getAuthStatus(): Promise<AuthStatus> {
    return { mode: 'OWNER_ONLY', passwordLoginActive: false, configured: false }
  }

  hasSession(): boolean {
    return true
  }

  async login(input: LoginInput): Promise<UserContext> {
    void input
    return mockUser
  }

  async logout(): Promise<void> {}

  async changePassword(input: ChangePasswordInput): Promise<UserContext> {
    void input
    return mockUser
  }

  async getAuthAdminStatus(): Promise<AuthAdminStatus> {
    return {
      configured: false,
      mode: 'OWNER_ONLY',
      activeUsers: 0,
      credentialsReady: 0,
      duplicates: [],
      usersMissingPassword: [],
    }
  }

  async initializeAuthentication(): Promise<AuthAdminStatus> {
    return await this.getAuthAdminStatus()
  }

  async listAuthSecurityUsers(): Promise<readonly AuthSecurityUser[]> {
    return []
  }

  async setTemporaryPassword(userUuid: string, password: string): Promise<void> {
    void userUuid
    void password
  }

  async unlockAuthUser(userUuid: string): Promise<void> {
    void userUuid
  }

  async revokeAuthUserSessions(userUuid: string): Promise<void> {
    void userUuid
  }

  async setAuthUserActive(userUuid: string, active: boolean): Promise<void> {
    void userUuid
    void active
  }

  async syncRolePermissions() {
    return {
      ok: true,
      profilesUpdated: 5,
      profilesCreated: 0,
      duplicateOrUnknownProfilesDisabled: 0,
      usersUpdated: 0,
      invalidUsers: [],
    }
  }

  async activateAuthentication(): Promise<void> {}

  async listMeetingParticipants(): Promise<readonly MeetingParticipant[]> {
    return this.#activeRows('Usuarios').map((row) => ({
      userUuid: String(row._uuid ?? ''),
      name: String(row.UserName ?? row.UserID ?? 'Usuario'),
      email: String(row.UserEmail ?? ''),
      role: String(row.UserRole ?? ''),
      phone: String(row.UserPhone ?? ''),
    })).filter((participant) => participant.email.includes('@'))
  }

  async listCompanyMeetings(): Promise<readonly CompanyMeeting[]> {
    return [...this.#meetings.values()].sort((left, right) => left.startAt.localeCompare(right.startAt))
  }

  async createCompanyMeeting(input: CreateCompanyMeetingInput): Promise<CreateCompanyMeetingResult> {
    const available = await this.listMeetingParticipants()
    const selected = available.filter((participant) => input.participantUuids.includes(participant.userUuid))
    const meetingUuid = this.#createUuid()
    const now = this.#now().toISOString()
    const meeting: CompanyMeeting = {
      meetingUuid,
      title: input.title,
      description: input.description,
      startAt: input.startAt,
      endAt: input.endAt,
      meetUrl: input.meetUrl,
      participants: selected,
      organizerName: mockUser.name ?? 'Usuario',
      organizerEmail: mockUser.email,
      createdAt: now,
    }
    this.#meetings.set(meetingUuid, meeting)
    const invitation = meetingInvitationText(meeting)
    if (selected.length > 0) {
      await this.createMeetingCommunication(
        meeting,
        'EMAIL',
        selected.map((participant) => participant.email).join(', '),
        invitation,
        now,
      )
    }
    const whatsappRecipients = selected
      .filter((participant) => input.whatsappParticipantUuids.includes(participant.userUuid) && participant.phone)
      .filter((participant, index, all) => all.findIndex((candidate) => candidate.phone === participant.phone) === index)
    for (const recipient of whatsappRecipients) {
      await this.createMeetingCommunication(meeting, 'WHATSAPP', recipient.phone, invitation, now, recipient.name)
    }
    return {
      meeting: { ...meeting },
      emailInvitations: selected.length > 0 ? 1 : 0,
      emailRecipients: selected.length,
      whatsappInvitations: whatsappRecipients.length,
    }
  }

  async listCommunications(): Promise<readonly ScheduledCommunication[]> {
    return [...this.#communications.values()]
      .sort((left, right) => left.scheduledAt.localeCompare(right.scheduledAt))
  }

  async listCalendarCommunications(): Promise<readonly CalendarCommunication[]> {
    return [...this.#communications.values()]
      .filter((item) => item.status !== 'CANCELADO' && item.entityTable !== 'Reuniones')
      .sort((left, right) => left.scheduledAt.localeCompare(right.scheduledAt))
      .map((item) => ({
        communicationUuid: item.communicationUuid,
        entityTable: item.entityTable,
        entityUuid: item.entityUuid,
        entityTitle: item.entityTitle,
        channel: item.channel,
        scheduledAt: item.scheduledAt,
        status: item.status,
        ownerUuid: mockUser.userUuid ?? '',
        ownerName: mockUser.name ?? mockUser.email,
      }))
  }

  async createCommunication(input: CreateCommunicationInput): Promise<ScheduledCommunication> {
    const communicationUuid = this.#createUuid()
    const record: ScheduledCommunication = {
      ...input,
      communicationUuid,
      status: 'PROGRAMADO',
      createdAt: this.#now().toISOString(),
      openedAt: '',
      sentAt: '',
      cancelledAt: '',
      cancellationReason: '',
      cancelledByName: '',
      cancelledByEmail: '',
    }
    this.#communications.set(communicationUuid, record)
    return { ...record }
  }

  async updateCommunicationStatus(
    communicationUuid: string,
    status: Extract<CommunicationStatus, 'ABIERTO' | 'ENVIADO' | 'REALIZADO' | 'CANCELADO'>,
    cancellationReason?: string,
  ): Promise<ScheduledCommunication> {
    const current = this.#communications.get(communicationUuid)
    if (!current) throw new Error('No se encontrÃ³ la comunicaciÃ³n programada.')
    const normalizedReason = cancellationReason?.trim() ?? ''
    if (['ENVIADO', 'REALIZADO', 'CANCELADO'].includes(current.status)) throw new Error('La comunicación ya está cerrada.')
    const task = isTaskChannel(current.channel)
    if ((status === 'ENVIADO' && task) || (status === 'REALIZADO' && !task)) throw new Error('Estado incompatible con la actividad.')
    if (status === 'CANCELADO' && !normalizedReason) {
      throw new Error('Captura el motivo de la cancelaciÃ³n.')
    }
    const timestamp = this.#now().toISOString()
    const next: ScheduledCommunication = {
      ...current,
      status,
      openedAt: status === 'ABIERTO' ? timestamp : current.openedAt,
      sentAt: status === 'ENVIADO' ? timestamp : current.sentAt,
      completedAt: status === 'REALIZADO' ? timestamp : current.completedAt ?? '',
      cancelledAt: status === 'CANCELADO' ? timestamp : current.cancelledAt,
      cancellationReason: status === 'CANCELADO' ? normalizedReason : current.cancellationReason ?? '',
      cancelledByName: status === 'CANCELADO' ? mockUser.name ?? mockUser.email : current.cancelledByName ?? '',
      cancelledByEmail: status === 'CANCELADO' ? mockUser.email : current.cancelledByEmail ?? '',
    }
    this.#communications.set(communicationUuid, next)
    return { ...next }
  }

  private async createMeetingCommunication(
    meeting: CompanyMeeting,
    channel: 'EMAIL' | 'WHATSAPP',
    recipient: string,
    message: string,
    scheduledAt: string,
    recipientName?: string,
  ): Promise<void> {
    const communicationUuid = this.#createUuid()
    this.#communications.set(communicationUuid, {
      communicationUuid,
      entityTable: 'Reuniones',
      entityUuid: meeting.meetingUuid,
      entityTitle: 'Reunión · ' + meeting.title,
      channel,
      recipient,
      ...(recipientName ? { recipientName } : {}),
      subject: channel === 'EMAIL' ? 'Invitación a reunión · ' + meeting.title : '',
      message,
      scheduledAt,
      status: 'PROGRAMADO',
      createdAt: scheduledAt,
      openedAt: '',
      sentAt: '',
      cancelledAt: '',
    })
  }

  async getSummaries(): Promise<readonly TableSummary[]> {
    return tableDefinitions.map((table) => ({
      name: table.name,
      module: table.module,
      description: table.description,
      icon: table.icon,
      rowCount: this.#activeRows(table.name).length,
    }))
  }

  async getDashboardOverview(): Promise<DashboardOverview> {
    const now = this.#now()
    const recentThreshold = now.getTime() - 30 * 24 * 60 * 60 * 1000
    const warehouse = this.#activeRows('ALMACEN')
    const purchases = this.#activeRows('COMPRAS')
    const exits = this.#activeRows('PEDIDOS')
    const contacts = this.#activeRows('Gestion Clientes')
    const clients = this.#activeRows('CLIENTES')
    const tickets = this.#activeRows('Ticket Soporte')
    const laboratory = this.#activeRows('Laboratorio')
    const services = this.#activeRows('INSTALACIONES')
    const stock = warehouse.map((row) => ({
      current: dashboardNumber(row.STOCK),
      minimum: dashboardNumber(row['STOCK MINIMO']),
      maximum: dashboardNumber(row['STOCK MAXIMO']),
    }))
    const recentPurchases = purchases.filter((row) => dashboardDate(row['FECHA COMPRA']) >= recentThreshold)
    const recentExits = exits.filter((row) => dashboardDate(row.FECHA) >= recentThreshold)
    const pendingCommunications = [...this.#communications.values()].filter(
      (item) => item.status === 'PROGRAMADO' || item.status === 'ABIERTO',
    )
    const openLaboratory = laboratory.filter((row) => !dashboardIsClosedLaboratory(row.ESTATUS))

    return {
      generatedAt: now.toISOString(),
      availableSections: ['inventory', 'crm', 'engineering', 'technical'],
      inventory: {
        products: warehouse.length,
        units: stock.reduce((total, item) => total + item.current, 0),
        outOfStock: stock.filter((item) => item.current <= 0).length,
        reorder: stock.filter((item) => item.current > 0 && item.minimum > 0 && item.current <= item.minimum).length,
        overstock: stock.filter((item) => item.maximum > 0 && item.current > item.maximum).length,
        adequate: stock.filter((item) => item.current > item.minimum && (item.maximum <= 0 || item.current <= item.maximum)).length,
        purchases30Days: recentPurchases.length,
        purchasedUnits30Days: dashboardSum(recentPurchases, 'CANTIDAD'),
        exits30Days: recentExits.length,
        exitedUnits30Days: dashboardSum(recentExits, 'EQUIPOS A VENDER'),
        netUnits30Days: dashboardSum(recentPurchases, 'CANTIDAD') - dashboardSum(recentExits, 'EQUIPOS A VENDER'),
      },
      crm: {
        clients: clients.filter((row) => dashboardText(row.Etapa_CRM).includes('CLIENTE')).length,
        prospects: clients.filter((row) => dashboardText(row.Etapa_CRM).includes('PROSPECTO')).length,
        contacts: contacts.length,
        contactsUpdated30Days: contacts.filter((row) => dashboardDate(row.Modificado ?? row._updatedAt) >= recentThreshold).length,
        contactsWithoutChannel: contacts.filter((row) => !dashboardContactChannel(row)).length,
        contactsWithoutResponsible: contacts.filter((row) => !String(row.Responsable ?? '').trim()).length,
      },
      engineering: {
        openTickets: tickets.filter((row) => !dashboardTicketStatus(row).includes('SOLUCIONADO')).length,
        ticketsInFollowUp: tickets.filter((row) => /SEGUIMIENTO|ESPERA/.test(dashboardTicketStatus(row))).length,
        laboratoryOpen: openLaboratory.length,
        laboratoryUrgent: openLaboratory.filter((row) => dashboardAgeDays(row['FECHA ENTRADA'], now) > 6).length,
        laboratoryDueSoon: openLaboratory.filter((row) => {
          const days = dashboardAgeDays(row['FECHA ENTRADA'], now)
          return days >= 4 && days <= 6
        }).length,
        laboratoryDamaged: laboratory.filter((row) => dashboardText(row.ESTATUS).includes('DANADO')).length,
      },
      technical: {
        services: services.length,
        services30Days: services.filter((row) => dashboardDate(row.FECHA) >= recentThreshold).length,
        openServices: services.filter((row) => !/COMPLETADO|FINALIZADO|CERRADO/.test(dashboardText(row.ESTATUS))).length,
      },
      communications: {
        pending: pendingCommunications.length,
        due: pendingCommunications.filter((item) => dashboardDate(item.scheduledAt) <= now.getTime()).length,
      },
    }
  }

  async list(table: string): Promise<readonly RowData[]> {
    this.#assertTable(table)
    return this.#activeRows(table).map(copyRow)
  }

  async get(table: string, rowUuid: string): Promise<RowData | undefined> {
    this.#assertTable(table)
    const row = this.#tables.get(table)?.get(rowUuid)
    return row && row._deleted !== true ? copyRow(row) : undefined
  }

  async getMedia(table: string, value: string): Promise<string | undefined> {
    this.#assertTable(table)
    return value.startsWith('data:image/') || value.startsWith('https://')
      ? value
      : undefined
  }

  async create(input: CreateRowInput): Promise<RowData> {
    this.#assertTable(input.table)
    const rowUuid =
      typeof input.values._uuid === 'string' ? input.values._uuid : this.#createUuid()

    if (this.#tables.get(input.table)?.has(rowUuid)) {
      throw new Error('Ya existe una fila con el identificador ' + rowUuid + '.')
    }

    const submitted = copyRow(input.values)
    const now = this.#now()
    if (input.table === 'ALMACEN') submitted['No. Item'] = this.#nextWarehouseItem()
    if (hasCrmCommentHistory(input.table)) {
      submitted.Comentarios = appendCrmCommentHistory(
        '',
        submitted.Comentarios,
        now,
        mockUser.email,
      )
    }
    if (isInventoryMovementTable(input.table)) {
      const timestamp = now.toISOString()
      const userLabel = movementAuditUserLabel(mockUser)
      submitted['REGISTRADO POR'] = userLabel
      submitted['FECHA DE REGISTRO'] = timestamp
      submitted['MODIFICADO POR'] = userLabel
      submitted['FECHA DE MODIFICACION'] = timestamp
    }
    const row = this.#applyFormulas(input.table, {
      ...submitted,
      _uuid: rowUuid,
      _updatedAt: now.toISOString(),
      _deleted: false,
    })
    this.#tables.get(input.table)?.set(rowUuid, row)
    return copyRow(row)
  }

  async update(input: UpdateRowInput): Promise<RowData> {
    this.#assertTable(input.table)
    const current = this.#tables.get(input.table)?.get(input.rowUuid)
    if (!current || current._deleted === true) {
      throw new Error('No se encontró la fila solicitada.')
    }
    if (String(current._updatedAt ?? '') !== String(input.expectedUpdatedAt ?? '')) {
      throw new Error(
        'Este registro fue modificado por otro usuario. Recarga la información antes de guardar.',
      )
    }

    const changes = copyRow(input.changes)
    const now = this.#now()
    if (hasCrmCommentHistory(input.table)) {
      changes.Comentarios = appendCrmCommentHistory(
        current.Comentarios,
        changes.Comentarios,
        now,
        mockUser.email,
      )
    }
    if (isInventoryMovementTable(input.table)) {
      changes['REGISTRADO POR'] = current['REGISTRADO POR']
      changes['FECHA DE REGISTRO'] = current['FECHA DE REGISTRO']
      changes['MODIFICADO POR'] = movementAuditUserLabel(mockUser)
      changes['FECHA DE MODIFICACION'] = now.toISOString()
    }
    const row = this.#applyFormulas(input.table, {
      ...current,
      ...changes,
      _uuid: input.rowUuid,
      _updatedAt: now.toISOString(),
    })
    this.#tables.get(input.table)?.set(input.rowUuid, row)
    return copyRow(row)
  }

  async delete(input: DeleteRowInput): Promise<RowData> {
    this.#assertTable(input.table)
    const current = this.#tables.get(input.table)?.get(input.rowUuid)
    if (!current || current._deleted === true) {
      throw new Error('No se encontró la fila solicitada.')
    }

    const row: RowData = {
      ...current,
      _deleted: true,
      _updatedAt: this.#now().toISOString(),
    }
    this.#tables.get(input.table)?.set(input.rowUuid, row)
    return copyRow(row)
  }

  #activeRows(table: string): readonly RowData[] {
    return [...(this.#tables.get(table)?.values() ?? [])].filter(
      (row) => row._deleted !== true,
    )
  }

  #nextWarehouseItem(): number {
    return [...(this.#tables.get('ALMACEN')?.values() ?? [])].reduce((maximum, row) => {
      const value = Number(row['No. Item'])
      return Number.isFinite(value) ? Math.max(maximum, Math.floor(value)) : maximum
    }, 0) + 1
  }

  #assertTable(table: string): void {
    if (!getTableDefinition(table)) {
      throw new Error('Tabla no registrada: ' + table)
    }
  }

  #applyFormulas(tableName: string, row: RowData): RowData {
    const table = getTableDefinition(tableName)
    if (!table) {
      return row
    }

    const context: FormulaContext = {
      now: this.#now(),
      user: mockUser,
      can: () => true,
      lookup: (targetTable, rowUuid) => this.#tables.get(targetTable)?.get(rowUuid),
    }
    const calculated = copyRow(row)

    for (const column of table.columns) {
      if (!column.formula) {
        continue
      }

      const value = column.formula(calculated, context)
      if (value !== undefined) {
        calculated[column.name] = value
      }
    }

    return calculated
  }
}

function isInventoryMovementTable(tableName: string): boolean {
  return tableName === 'COMPRAS' || tableName === 'PEDIDOS'
}

function movementAuditUserLabel(user: UserContext): string {
  const name = user.name?.trim() ?? ''
  const email = user.email.trim()
  return name && email ? name + ' · ' + email : name || email || 'Usuario autenticado'
}

export const mockRepository = new MockRepository()

function meetingInvitationText(meeting: CompanyMeeting): string {
  return [
    'Reunión TRAIOT: ' + meeting.title,
    'Inicio: ' + meeting.startAt,
    'Google Meet: ' + meeting.meetUrl,
    meeting.description,
  ].filter(Boolean).join('\n\n')
}

function dashboardNumber(value: unknown): number {
  const parsed = Number(dashboardScalar(value).replace(/,/g, '') || 0)
  return Number.isFinite(parsed) ? parsed : 0
}

function dashboardText(value: unknown): string {
  return dashboardScalar(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleUpperCase('es-MX')
}

function dashboardDate(value: unknown): number {
  if (value instanceof Date) return value.getTime()
  const text = dashboardScalar(value).trim()
  const localMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(text)
  const date = localMatch
    ? new Date(Number(localMatch[3]), Number(localMatch[2]) - 1, Number(localMatch[1]))
    : new Date(text)
  const timestamp = date.getTime()
  return Number.isFinite(timestamp) ? timestamp : 0
}

function dashboardScalar(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
    : ''
}

function dashboardSum(rows: readonly RowData[], column: string): number {
  return rows.reduce((total, row) => total + dashboardNumber(row[column]), 0)
}

function dashboardContactChannel(row: RowData): boolean {
  return ['Móvil', 'Teléfono del trabajo', 'Otro número de teléfono', 'E-mail del trabajo']
    .some((column) => String(row[column] ?? '').trim())
}

function dashboardTicketStatus(row: RowData): string {
  const key = Object.keys(row).find((candidate) => dashboardText(candidate).includes('ESTATUS'))
  return dashboardText(key ? row[key] : '')
}

function dashboardIsClosedLaboratory(value: unknown): boolean {
  return /DANADO|ENVIADO A MATRIZ|ENTREGADO|FUNCIONAL/.test(dashboardText(value))
}

function dashboardAgeDays(value: unknown, now: Date): number {
  const timestamp = dashboardDate(value)
  return timestamp ? Math.max(0, Math.floor((now.getTime() - timestamp) / 86_400_000)) : 0
}
