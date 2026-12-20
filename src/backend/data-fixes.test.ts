import { readFileSync } from 'node:fs'
import { createContext, runInContext } from 'node:vm'

import { describe, expect, it } from 'vitest'

describe('corrección de la ficha del PioneerX 100', () => {
  it('actualiza dimensiones, peso e impermeabilidad sin duplicar el comentario', () => {
    const rows: unknown[][] = [
      ['_uuid', '_updatedAt', 'Modelo', 'Dimensiones', 'Peso_g', 'Comentario'],
      ['a', 'old', 'PioneerX 100', '10x5', 90, 'Equipo de entrada'],
      ['b', 'old', 'PioneerX 101', '1x1', 1, ''],
    ]
    const sheet = {
      getDataRange: () => ({ getValues: () => rows.map((row) => [...row]) }),
      getRange: (row: number, column: number) => ({
        setValue: (value: unknown) => { rows[row - 1]![column - 1] = value },
      }),
    }
    const sandbox = createContext({
      normalizeCell_: (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''),
      requireApiTable_: () => ({}),
      requireApiSheet_: () => sheet,
      SpreadsheetApp: { flush: () => undefined },
    }) as { fixPioneerX100Spec_: (spreadsheet: unknown, now: string) => { rowsUpdated: number } }
    runInContext(readFileSync('apps-script/91_DataFixes.gs', 'utf8'), sandbox)

    expect(sandbox.fixPioneerX100Spec_({}, 'now').rowsUpdated).toBe(1)
    expect(rows[1]).toEqual([
      'a',
      'now',
      'PioneerX 100',
      '105.7 mm × 57.6 mm × 16.8 mm (4.16″ × 2.26″ × 0.66″)',
      55,
      'Equipo de entrada\nImpermeable: estándar IP4, opcional IP67.',
    ])
    expect(rows[2]).toEqual(['b', 'old', 'PioneerX 101', '1x1', 1, ''])

    sandbox.fixPioneerX100Spec_({}, 'later')
    expect(rows[1]![5]).toBe('Equipo de entrada\nImpermeable: estándar IP4, opcional IP67.')
  })
})
