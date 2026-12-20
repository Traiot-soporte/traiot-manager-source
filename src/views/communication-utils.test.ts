import { describe, expect, it } from 'vitest'

import {
  callHref,
  communicationProfilePath,
  emailHref,
  groupCommunicationsByDay,
  isTaskChannel,
  mapHref,
  normalizeWhatsAppPhone,
  phoneHrefs,
  visitHref,
  whatsappHref,
} from '@/views/communication-utils'

describe('agenda ordenada por horario', () => {
  it('agrupa atrasadas, hoy, mañana y días siguientes en orden de hora', () => {
    // 19 dic 2026, 12:00 en Ciudad de México.
    const now = new Date('2026-12-19T18:00:00.000Z').getTime()
    const item = (id: string, scheduledAt: string) => ({ id, scheduledAt })
    const groups = groupCommunicationsByDay([
      item('pasado-mañana', '2026-12-21T16:00:00.000Z'),
      item('hoy-tarde', '2026-12-19T23:00:00.000Z'),
      item('ayer', '2026-12-18T17:00:00.000Z'),
      item('hoy-mañana', '2026-12-19T15:00:00.000Z'),
      item('mañana', '2026-12-20T15:00:00.000Z'),
      item('roto', 'sin fecha'),
      item('antier', '2026-12-17T17:00:00.000Z'),
    ], now)

    expect(groups.map((group) => [group.label, group.items.map((entry) => entry.id)])).toEqual([
      ['Atrasadas', ['antier', 'ayer']],
      ['Hoy', ['hoy-mañana', 'hoy-tarde']],
      ['Mañana', ['mañana']],
      ['Lunes, 21 de diciembre', ['pasado-mañana']],
      ['Sin fecha', ['roto']],
    ])
    expect(groups[0]?.overdue).toBe(true)
  })

  it('enlaza el perfil del prospecto o cliente y reconoce el seguimiento como tarea', () => {
    expect(communicationProfilePath({ entityTable: 'Gestion Clientes', entityUuid: 'abc' })).toBe('/tablas/Gestion%20Clientes/abc')
    expect(communicationProfilePath({ entityTable: 'CLIENTES', entityUuid: 'xyz' })).toBe('/tablas/CLIENTES/xyz')
    expect(communicationProfilePath({ entityTable: 'Reuniones', entityUuid: 'm1' })).toBeUndefined()
    expect(isTaskChannel('SEGUIMIENTO')).toBe(true)
    expect(isTaskChannel('WHATSAPP')).toBe(false)
  })
})

describe('acciones de comunicación', () => {
  it('abre llamadas externas y ubicaciones sin aceptar protocolos peligrosos', () => {
    expect(callHref('+52 (81) 1234-5678')).toBe('tel:+528112345678')
    expect(callHref('8112345678')).toBe('tel:8112345678')
    expect(callHref('123')).toBeUndefined()
    expect(callHref('javascript:8112345678')).toBeUndefined()
    expect(callHref('1234567890123456')).toBeUndefined()
    expect(visitHref('Av. Reforma 10, CDMX')).toBe('https://www.google.com/maps/search/?api=1&query=Av.%20Reforma%2010%2C%20CDMX')
    expect(visitHref('https://maps.app.goo.gl/abc123')).toBe('https://maps.app.goo.gl/abc123')
    for (const invalid of ['', 'javascript:alert(1)', 'data:text/html,test', '//evil.test', 'https://', 'https://user:pass@example.com', 'á'.repeat(1000)]) {
      expect(visitHref(invalid)).toBeUndefined()
    }
  })
  it('genera correo, llamada, WhatsApp y mapa solo con valores válidos', () => {
    expect(emailHref('ventas@traiot.com.mx')).toBe('mailto:ventas@traiot.com.mx')
    expect(emailHref('ventas@traiot.com.mx; soporte@traiot.com.mx')).toBe(
      'mailto:ventas@traiot.com.mx,soporte@traiot.com.mx',
    )
    expect(emailHref('correo-invalido')).toBeUndefined()
    expect(emailHref('ventas@traiot.com.mx, correo-invalido')).toBeUndefined()
    expect(phoneHrefs({ name: 'TELEFONO', type: 'Text' }, '(81) 1234-5678')).toEqual({
      tel: 'tel:8112345678',
      whatsapp: 'https://wa.me/528112345678',
    })
    expect(normalizeWhatsAppPhone('+52 81 1234 5678')).toBe('528112345678')
    expect(whatsappHref('81 1234 5678', 'Hola, ¿cómo estás?')).toBe(
      'https://wa.me/528112345678?text=Hola%2C%20%C2%BFc%C3%B3mo%20est%C3%A1s%3F',
    )
    expect(emailHref('ventas@traiot.com.mx', { subject: 'Seguimiento', body: 'Hola' })).toBe(
      'mailto:ventas@traiot.com.mx?subject=Seguimiento&body=Hola',
    )
    const preparedEmail = emailHref('s.longoria@ukko.mx', {
      subject: 'Seguimiento TRAIOT - UKKO',
      body: 'Hola Sergio Longoria,\n\nQuedamos atentos.',
    })
    expect(preparedEmail).toBe(
      'mailto:s.longoria@ukko.mx?subject=Seguimiento%20TRAIOT%20-%20UKKO&body=Hola%20Sergio%20Longoria%2C%0A%0AQuedamos%20atentos.',
    )
    expect(preparedEmail).not.toContain('+')
    expect(mapHref({ name: 'DIRECCION', type: 'Text' }, 'Monterrey, NL')).toContain('google.com/maps')
  })
})
