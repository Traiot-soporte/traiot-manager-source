import { readFileSync } from 'node:fs'
import { createContext, runInContext } from 'node:vm'

import { describe, expect, it } from 'vitest'

interface Item { key: string; at: Date; kind: string; title: string; owner: string; canBeOverdue: boolean }

interface TelegramSandbox {
  selectTelegramReminders_: (agenda: Item[], now: Date, sent: Record<string, number>) => Item[]
  buildTelegramSummary_: (data: object, now: Date) => string
  enviarResumenTelegram: () => unknown
  callTelegram_: (method: string, payload: object) => unknown
}

function loadSandbox(activeEmail = '', overrides: Record<string, unknown> = {}): TelegramSandbox {
  const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '')
  const sandbox = createContext({
    normalizeLookupValue_: (value: unknown) => text(value).toUpperCase(),
    normalizeApiEmail_: (value: unknown) => text(value).toLowerCase(),
    calculateInventoryPurchaseNotice_: (stock: number, minimum: number) =>
      minimum > 0 && stock <= minimum ? 'REABASTECER' : 'NIVEL ADECUADO',
    TRAIOT_DEFAULT_CONFIG: { timeZone: 'America/Mexico_City' },
    Utilities: { formatDate: (date: Date) => date.toISOString().slice(0, 10) },
    Session: {
      getActiveUser: () => ({ getEmail: () => activeEmail }),
      getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' }),
    },
    ...overrides,
  })
  runInContext(readFileSync('apps-script/83_Telegram.gs', 'utf8'), sandbox)
  return sandbox as unknown as TelegramSandbox
}

const item = (key: string, iso: string, canBeOverdue = true): Item =>
  ({ key, at: new Date(iso), kind: 'Llamada', title: key, owner: '', canBeOverdue })

describe('avisos de Telegram', () => {
  it('recuerda solo lo que empieza en 30 minutos y no se ha avisado', () => {
    const now = new Date('2026-12-12T15:00:00Z')
    const agenda = [
      item('pasada', '2026-12-12T14:59:00Z'),
      item('proxima', '2026-12-12T15:20:00Z'),
      item('avisada', '2026-12-12T15:10:00Z'),
      item('lejana', '2026-12-12T16:00:00Z'),
    ]
    const sent = { avisada: Date.parse('2026-12-12T15:10:00Z') }
    expect(loadSandbox().selectTelegramReminders_(agenda, now, sent).map((entry) => entry.key)).toEqual(['proxima'])
  })

  it('resume atrasadas, agenda, pedidos, compras y stock', () => {
    const summary = loadSandbox().buildTelegramSummary_({
      agenda: [item('vencida', '2026-12-10T15:00:00Z'), item('junta-vieja', '2026-12-10T15:00:00Z', false), item('hoy', '2026-12-12T18:00:00Z')],
      orders: [{ 'ID PEDIDO': 'P-1', 'ESTATUS PEDIDO': 'PENDIENTE APROBACION' }, { 'ID PEDIDO': 'P-2', 'ESTATUS PEDIDO': 'APROBADO' }],
      purchases: [{ 'ID COMPRA': 'C-1', 'ESTATUS COMPRA': 'EN CAMINO' }],
      products: [{ NOMBRE: 'GPS', STOCK: 1, 'STOCK MINIMO': 5 }],
    }, new Date('2026-12-12T14:00:00Z'))
    for (const expected of ['vencida', 'hoy', 'P-1', 'C-1', 'quedan 1']) expect(summary).toContain(expected)
    expect(summary).not.toContain('junta-vieja')
    expect(summary).not.toContain('P-2')
  })

  it('muestra la causa de un fallo de conexión sin revelar el token', () => {
    const token = '123:secreto_abc'
    const api = loadSandbox('', {
      PropertiesService: { getScriptProperties: () => ({ getProperty: () => ` ${token}\n` }) },
      UrlFetchApp: { fetch: (url: string) => { throw new Error(`Sin permiso para ${url}`) } },
    })
    let message = ''
    try { api.callTelegram_('getUpdates', {}) } catch (error) { message = (error as Error).message }
    expect(message).toContain('Sin permiso')
    expect(message).not.toContain(token)
  })

  it('rechaza llamadas anónimas desde la web', () => {
    expect(() => loadSandbox('').enviarResumenTelegram()).toThrow('cuenta propietaria')
  })
})
