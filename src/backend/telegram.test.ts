import { readFileSync } from 'node:fs'
import { createContext, runInContext } from 'node:vm'

import { describe, expect, it } from 'vitest'

interface Item {
  key: string
  at: Date
  kind: string
  title: string
  owner: string
  recipients: string[]
  entityTable: string
  entityUuid: string
  canBeOverdue: boolean
}

interface Reminder { key: string; item: Item; userUuid: string }

interface LinkStatus { configured: boolean; linked: boolean; botUsername: string }

interface TelegramSandbox {
  selectTelegramReminders_: (agenda: Item[], now: Date, sent: Record<string, number>, links: object) => Reminder[]
  buildTelegramSummary_: (data: object, now: Date) => string
  buildTelegramPersonalSummary_: (agenda: Item[], userUuid: string, now: Date) => string
  formatTelegramActivity_: (item: Item, personal: boolean) => string
  sendTelegramToUser_: (links: Record<string, unknown>, userUuid: string, text: string) => boolean
  enviarResumenTelegram: () => unknown
  callTelegram_: (method: string, payload: object) => unknown
  getTelegramLinkStatus_: (user: object) => LinkStatus
  startTelegramLink_: (user: object) => { url: string; expiresAt: string }
  checkTelegramLink_: (user: object) => LinkStatus
  unlinkTelegram_: (user: object) => LinkStatus
}

const TOKEN = '123:secreto_abc'

function loadSandbox(activeEmail = '', overrides: Record<string, unknown> = {}): TelegramSandbox {
  const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '')
  const sandbox = createContext({
    console: { log: () => undefined, warn: () => undefined },
    normalizeCell_: text,
    normalizeLookupValue_: (value: unknown) => text(value).toUpperCase(),
    normalizeApiEmail_: (value: unknown) => text(value).toLowerCase(),
    calculateInventoryPurchaseNotice_: (stock: number, minimum: number) =>
      minimum > 0 && stock <= minimum ? 'REABASTECER' : 'NIVEL ADECUADO',
    TRAIOT_DEFAULT_CONFIG: { timeZone: 'America/Mexico_City' },
    Utilities: {
      formatDate: (date: Date) => date.toISOString().slice(0, 10),
      getUuid: () => 'abcd1234-ef56-7890-abcd-1234567890ab',
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock: () => undefined, releaseLock: () => undefined }) },
    openConfiguredSpreadsheet_: () => ({}),
    readAuthUsers_: () => [{ _uuid: 'USER-1', UserName: 'Ana' }],
    Session: {
      getActiveUser: () => ({ getEmail: () => activeEmail }),
      getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' }),
    },
    ...overrides,
  })
  runInContext(readFileSync('apps-script/83_Telegram.gs', 'utf8'), sandbox)
  return sandbox as unknown as TelegramSandbox
}

/** Bot de Telegram falso con propiedades del script en memoria. */
function fakeTelegram(initial: Record<string, string> = {}) {
  const properties: Record<string, string> = { TELEGRAM_BOT_TOKEN: TOKEN, ...initial }
  const calls: { method: string; payload: Record<string, unknown> }[] = []
  let updates: object[] = []
  const blocked = new Set<string>()
  const services = {
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (name: string) => properties[name] ?? null,
        setProperty: (name: string, value: string) => { properties[name] = value },
      }),
    },
    UrlFetchApp: {
      fetch: (url: string, options: { payload: string }) => {
        const method = url.split('/').pop() ?? ''
        const payload = JSON.parse(options.payload) as Record<string, unknown>
        calls.push({ method, payload })
        let body: object = { ok: true, result: true }
        if (method === 'getMe') body = { ok: true, result: { username: 'TraiotBot' } }
        if (method === 'getUpdates') body = { ok: true, result: updates }
        if (method === 'sendMessage' && blocked.has(String(payload.chat_id))) {
          body = { ok: false, description: 'Forbidden: bot was blocked by the user' }
        }
        return { getContentText: () => JSON.stringify(body), getResponseCode: () => 200 }
      },
    },
  }
  return {
    services,
    properties,
    calls,
    block: (chatId: string) => blocked.add(chatId),
    receive: (...messages: { chatId: number; text: string; type?: string }[]) => {
      updates = messages.map((message, index) => ({
        update_id: 100 + index,
        message: { chat: { id: message.chatId, type: message.type ?? 'private' }, text: message.text },
      }))
    },
    json: (name: string) => JSON.parse(properties[name] ?? '{}') as Record<string, Record<string, unknown>>,
  }
}

const item = (key: string, iso: string, recipients: string[] = ['user-1'], canBeOverdue = true): Item => ({
  key, at: new Date(iso), kind: 'Llamada', title: key, owner: '', recipients,
  entityTable: 'Gestion Clientes', entityUuid: 'row-' + key, canBeOverdue,
})

const user = { userUuid: 'USER-1' }

describe('avisos de Telegram', () => {
  it('recuerda en 30 minutos solo a las personas vinculadas y una sola vez', () => {
    const now = new Date('2026-12-12T15:00:00Z')
    const agenda = [
      item('pasada', '2026-12-12T14:59:00Z'),
      item('proxima', '2026-12-12T15:20:00Z', ['user-1', 'user-2', 'sin-telegram']),
      item('avisada', '2026-12-12T15:10:00Z'),
      item('lejana', '2026-12-12T16:00:00Z'),
    ]
    const sent = { 'avisada|user-1': Date.parse('2026-12-12T15:10:00Z') }
    const links = { 'user-1': { chatId: '1' }, 'user-2': { chatId: '2' } }
    expect(loadSandbox().selectTelegramReminders_(agenda, now, sent, links).map((entry) => entry.key))
      .toEqual(['proxima|user-1', 'proxima|user-2'])
  })

  it('arma el resumen personal solo con las actividades de esa persona', () => {
    const api = loadSandbox()
    const now = new Date('2026-12-12T14:00:00Z')
    const agenda = [
      item('mia-vencida', '2026-12-10T15:00:00Z'),
      item('mia-hoy', '2026-12-12T18:00:00Z'),
      item('ajena', '2026-12-12T18:00:00Z', ['user-2']),
    ]
    const summary = api.buildTelegramPersonalSummary_(agenda, 'user-1', now)
    expect(summary).toContain('mia-vencida')
    expect(summary).toContain('mia-hoy')
    expect(summary).not.toContain('ajena')
    expect(api.buildTelegramPersonalSummary_(agenda, 'user-3', now)).toBe('')
  })

  it('enlaza el perfil del prospecto si hay URL de la app', () => {
    const telegram = fakeTelegram({ TRAIOT_APP_URL: 'https://app.example.com/#/inicio' })
    const line = loadSandbox('', telegram.services).formatTelegramActivity_(item('x', '2026-12-12T18:00:00Z'), true)
    expect(line).toContain('https://app.example.com/#/tablas/Gestion%20Clientes/row-x')
  })

  it('resume atrasadas, agenda, pedidos, compras y stock para el grupo', () => {
    const summary = loadSandbox().buildTelegramSummary_({
      agenda: [item('vencida', '2026-12-10T15:00:00Z'), item('junta-vieja', '2026-12-10T15:00:00Z', [], false), item('hoy', '2026-12-12T18:00:00Z')],
      orders: [{ 'ID PEDIDO': 'P-1', 'ESTATUS PEDIDO': 'PENDIENTE APROBACION' }, { 'ID PEDIDO': 'P-2', 'ESTATUS PEDIDO': 'APROBADO' }],
      purchases: [{ 'ID COMPRA': 'C-1', 'ESTATUS COMPRA': 'EN CAMINO' }],
      products: [{ NOMBRE: 'GPS', STOCK: 1, 'STOCK MINIMO': 5 }],
    }, new Date('2026-12-12T14:00:00Z'))
    for (const expected of ['vencida', 'hoy', 'P-1', 'C-1', 'quedan 1']) expect(summary).toContain(expected)
    expect(summary).not.toContain('junta-vieja')
    expect(summary).not.toContain('P-2')
  })

  it('vincula el chat cuando la persona presiona Iniciar con su enlace', () => {
    const telegram = fakeTelegram()
    const api = loadSandbox('', telegram.services)

    expect(api.getTelegramLinkStatus_(user)).toEqual({ configured: true, linked: false, botUsername: 'TraiotBot' })
    const { url } = api.startTelegramLink_(user)
    expect(url).toBe('https://t.me/TraiotBot?start=abcd1234ef567890')

    telegram.receive(
      { chatId: 999, text: '/start codigo-falso' },
      { chatId: 555, text: '/start abcd1234ef567890', type: 'group' },
      { chatId: 777, text: '/start abcd1234ef567890' },
    )
    expect(api.checkTelegramLink_(user).linked).toBe(true)
    expect(telegram.json('TRAIOT_TELEGRAM_LINKS')['user-1']).toMatchObject({ chatId: '777', name: 'Ana' })
    expect(telegram.json('TRAIOT_TELEGRAM_LINK_CODES')).toEqual({})
    expect(telegram.properties.TRAIOT_TELEGRAM_UPDATE_OFFSET).toBe('103')

    const replies = telegram.calls.filter((call) => call.method === 'sendMessage')
    expect(replies.map((call) => call.payload.chat_id)).toEqual(['999', '777'])
    expect(String(replies[0]?.payload.text)).toContain('venció')
  })

  it('no acepta un enlace vencido', () => {
    const telegram = fakeTelegram({
      TRAIOT_TELEGRAM_LINK_CODES: JSON.stringify({ viejo: { userUuid: 'user-1', expiresAt: 1 } }),
    })
    const api = loadSandbox('', telegram.services)
    telegram.receive({ chatId: 777, text: '/start viejo' })
    expect(api.checkTelegramLink_(user).linked).toBe(false)
  })

  it('desvincula con /stop desde Telegram o desde TRAIOT', () => {
    const telegram = fakeTelegram({
      TRAIOT_TELEGRAM_LINKS: JSON.stringify({ 'user-1': { chatId: '777' }, 'user-2': { chatId: '888' } }),
    })
    const api = loadSandbox('', telegram.services)
    telegram.receive({ chatId: 777, text: '/stop' })
    expect(api.checkTelegramLink_(user).linked).toBe(false)

    telegram.receive()
    expect(api.unlinkTelegram_({ userUuid: 'user-2' }).linked).toBe(false)
    expect(telegram.json('TRAIOT_TELEGRAM_LINKS')).toEqual({})
  })

  it('quita el vínculo si la persona bloqueó el bot', () => {
    const telegram = fakeTelegram()
    telegram.block('777')
    const links: Record<string, unknown> = { 'user-1': { chatId: '777' } }
    expect(loadSandbox('', telegram.services).sendTelegramToUser_(links, 'user-1', 'hola')).toBe(false)
    expect(links).toEqual({})
  })

  it('muestra la causa de un fallo de conexión sin revelar el token', () => {
    const api = loadSandbox('', {
      PropertiesService: { getScriptProperties: () => ({ getProperty: () => ` ${TOKEN}\n` }) },
      UrlFetchApp: { fetch: (url: string) => { throw new Error(`Sin permiso para ${url}`) } },
    })
    let message = ''
    try { api.callTelegram_('getUpdates', {}) } catch (error) { message = (error as Error).message }
    expect(message).toContain('Sin permiso')
    expect(message).not.toContain(TOKEN)
  })

  it('rechaza llamadas anónimas desde la web', () => {
    expect(() => loadSandbox('').enviarResumenTelegram()).toThrow('cuenta propietaria')
  })
})
