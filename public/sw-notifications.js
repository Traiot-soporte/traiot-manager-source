// Abre TRAIOT en la actividad al tocar una notificación de recordatorio.
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = event.notification.data && event.notification.data.url

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of windows) {
      if (!('focus' in client)) continue
      await client.focus()
      if (url && 'navigate' in client) {
        try {
          await client.navigate(url)
        } catch {
          // La ventana sigue abierta aunque no se pueda cambiar de ruta.
        }
      }
      return
    }
    if (url) await self.clients.openWindow(url)
  })())
})
