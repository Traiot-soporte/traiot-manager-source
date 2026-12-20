import { readdirSync, readFileSync } from 'node:fs'
import { createContext, runInContext } from 'node:vm'

import { describe, expect, it } from 'vitest'

// Unicas funciones que un visitante anonimo puede invocar.
const WEB_ENTRY_POINTS = ['apiRequest', 'doGet', 'doPost']
const OWNER = 'owner@example.com'

function loadBackend(activeEmail: string) {
  const touched: string[] = []
  // Cualquier acceso a estos servicios antes de validar al propietario queda registrado.
  const service = (name: string) => new Proxy({}, {
    get: () => () => {
      touched.push(name)
      throw new Error(`Servicio usado: ${name}`)
    },
  })
  const sandbox = createContext({
    console,
    Session: {
      getActiveUser: () => ({ getEmail: () => activeEmail }),
      getEffectiveUser: () => ({ getEmail: () => OWNER }),
    },
    ...Object.fromEntries([
      'CacheService', 'DriveApp', 'LockService', 'PropertiesService',
      'ScriptApp', 'SpreadsheetApp', 'UrlFetchApp', 'Utilities',
    ].map((name) => [name, service(name)])),
  }) as Record<string, unknown>
  const builtIns = new Set(Object.keys(sandbox))

  for (const file of readdirSync('apps-script').filter((name) => name.endsWith('.gs')).sort()) {
    runInContext(readFileSync(`apps-script/${file}`, 'utf8'), sandbox, { filename: file })
  }

  const publicFunctions = Object.keys(sandbox)
    .filter((name) => !builtIns.has(name) && !name.endsWith('_') && typeof sandbox[name] === 'function')
  return { sandbox, touched, publicFunctions }
}

const adminFunctions = loadBackend('').publicFunctions
  .filter((name) => !WEB_ENTRY_POINTS.includes(name))

describe('funciones publicas de Apps Script', () => {
  it('detecta las funciones administrativas y los puntos de entrada web', () => {
    expect(loadBackend('').publicFunctions).toEqual(expect.arrayContaining(WEB_ENTRY_POINTS))
    expect(adminFunctions).toEqual(expect.arrayContaining(['desactivarAutenticacion', 'diagnosticarAutenticacion']))
  })

  it.each(adminFunctions)('%s rechaza visitantes anonimos y otras cuentas', (name) => {
    for (const email of ['', 'otra@example.com']) {
      const { sandbox, touched } = loadBackend(email)
      expect(() => (sandbox[name] as () => unknown)()).toThrow('cuenta propietaria')
      expect(touched).toEqual([])
    }
  })

  it('permite la ejecucion a la cuenta propietaria', () => {
    const { sandbox, touched } = loadBackend(OWNER)
    expect(() => (sandbox.desactivarAutenticacion as () => unknown)()).toThrow('Servicio usado')
    expect(touched).toEqual(['PropertiesService'])
  })
})
