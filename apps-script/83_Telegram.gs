/**
 * Avisos de pendientes por Telegram: resumen diario y recordatorios.
 *
 * Script Properties:
 *   TELEGRAM_BOT_TOKEN  Token entregado por @BotFather. Nunca en el codigo.
 *   TELEGRAM_CHAT_ID    Chat, grupo o canal destino.
 *
 * El mensaje muestra actividad, cliente, responsable y hora. No incluye
 * telefonos, correos ni el texto de cada actividad.
 */
var TRAIOT_TELEGRAM_SENT_PROPERTY = 'TRAIOT_TELEGRAM_SENT';
var TRAIOT_TELEGRAM_REMINDER_MINUTES = 30;
var TRAIOT_TELEGRAM_SUMMARY_HOUR = 8;
var TRAIOT_TELEGRAM_MAX_ITEMS = 15;

/** Paso 1: la persona abre el bot, presiona Iniciar y se ejecuta esta funcion. */
function detectarChatTelegram() {
  assertTelegramOwner_();
  var chats = {};
  callTelegram_('getUpdates', {}).forEach(function (update) {
    var message = update.message || update.channel_post || (update.my_chat_member || {});
    var chat = message.chat;
    if (!chat) return;
    chats[chat.id] = chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.username || '';
  });
  console.log(JSON.stringify(chats, null, 2));
  return chats;
}

/** Paso 2: confirma que el token y el destino funcionan. */
function probarTelegram() {
  assertTelegramOwner_();
  sendTelegramMessage_('TRAIOT Manager: la conexión con Telegram funciona.');
  return { ok: true };
}

/** Paso 3: programa los envios automaticos. Se puede repetir sin duplicarlos. */
function activarAvisosTelegram() {
  assertTelegramOwner_();
  desactivarAvisosTelegram();
  ScriptApp.newTrigger('enviarResumenTelegram')
    .timeBased()
    .atHour(TRAIOT_TELEGRAM_SUMMARY_HOUR)
    .everyDays(1)
    .inTimezone(TRAIOT_DEFAULT_CONFIG.timeZone)
    .create();
  ScriptApp.newTrigger('enviarRecordatoriosTelegram').timeBased().everyMinutes(5).create();
  return { ok: true };
}

function desactivarAvisosTelegram() {
  assertTelegramOwner_();
  var handlers = ['enviarResumenTelegram', 'enviarRecordatoriosTelegram'];
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (handlers.indexOf(trigger.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(trigger);
  });
  return { ok: true };
}

function enviarResumenTelegram() {
  assertTelegramOwner_();
  sendTelegramMessage_(buildTelegramSummary_(readTelegramPendingData_(), new Date()));
  return { ok: true };
}

function enviarRecordatoriosTelegram() {
  assertTelegramOwner_();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return { ok: true, sent: 0 };

  try {
    var properties = PropertiesService.getScriptProperties();
    var now = new Date();
    var sent = {};
    try {
      sent = JSON.parse(properties.getProperty(TRAIOT_TELEGRAM_SENT_PROPERTY) || '{}');
    } catch (error) {
      sent = {};
    }
    // Se olvidan las actividades que ya pasaron.
    Object.keys(sent).forEach(function (key) {
      if (sent[key] < now.getTime()) delete sent[key];
    });

    var due = selectTelegramReminders_(readTelegramAgenda_(), now, sent);
    due.forEach(function (item) {
      sendTelegramMessage_('⏰ Recordatorio\n' + formatTelegramActivity_(item));
      sent[item.key] = item.at.getTime();
      properties.setProperty(TRAIOT_TELEGRAM_SENT_PROPERTY, JSON.stringify(sent));
    });
    return { ok: true, sent: due.length };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Las funciones publicas son invocables desde la pagina web con
 * google.script.run; solo la cuenta propietaria puede ejecutarlas.
 */
function assertTelegramOwner_() {
  var active = normalizeApiEmail_(Session.getActiveUser().getEmail());
  if (!active || active !== normalizeApiEmail_(Session.getEffectiveUser().getEmail())) {
    throw new Error('Solo la cuenta propietaria puede ejecutar esta función.');
  }
}

function callTelegram_(method, payload) {
  var token = String(PropertiesService.getScriptProperties().getProperty('TELEGRAM_BOT_TOKEN') || '').trim();
  if (!token) throw new Error('Falta la Script Property TELEGRAM_BOT_TOKEN.');
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token)) {
    throw new Error('TELEGRAM_BOT_TOKEN no tiene el formato de BotFather (numeros:letras). Vuelve a copiarlo.');
  }

  var response;
  try {
    response = UrlFetchApp.fetch('https://api.telegram.org/bot' + token + '/' + method, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });
  } catch (error) {
    // El mensaje original puede contener la URL con el token: se oculta.
    var reason = String((error && error.message) || error).split(token).join('***');
    throw new Error('No fue posible conectar con Telegram: ' + reason);
  }

  var body = JSON.parse(response.getContentText() || '{}');
  if (!body.ok) {
    throw new Error('Telegram rechazó la solicitud: ' + (body.description || response.getResponseCode()));
  }
  return body.result;
}

function sendTelegramMessage_(text) {
  var chatId = PropertiesService.getScriptProperties().getProperty('TELEGRAM_CHAT_ID');
  if (!chatId) throw new Error('Falta la Script Property TELEGRAM_CHAT_ID.');
  callTelegram_('sendMessage', { chat_id: chatId, text: String(text).slice(0, 4096) });
}

/** Llamadas, visitas, correos, WhatsApp y reuniones que siguen abiertos. */
function readTelegramAgenda_() {
  var spreadsheet = openConfiguredSpreadsheet_();
  var names = {};
  readAuthUsers_(spreadsheet).forEach(function (user) {
    names[normalizeCell_(user._uuid).toLowerCase()] = normalizeCell_(user.UserName);
  });
  var labels = { LLAMADA: 'Llamada', VISITA: 'Visita', EMAIL: 'Correo', WHATSAPP: 'WhatsApp' };
  var agenda = [];

  readTelegramSheet_(spreadsheet, TRAIOT_COMMUNICATIONS_SHEET).forEach(function (record) {
    // Las invitaciones de reuniones ya aparecen como la reunion misma.
    if (normalizeCell_(record.EntityTable) === 'Reuniones') return;
    if (['PROGRAMADO', 'ABIERTO'].indexOf(normalizeCell_(record.Status)) < 0) return;
    agenda.push({
      key: normalizeCell_(record.CommunicationUuid),
      at: new Date(record.ScheduledAt),
      kind: labels[normalizeCell_(record.Channel)] || 'Actividad',
      title: normalizeCell_(record.EntityTitle),
      owner: names[normalizeCell_(record.CreatedByUuid).toLowerCase()] || '',
      canBeOverdue: true
    });
  });

  readTelegramSheet_(spreadsheet, TRAIOT_MEETINGS_SHEET).forEach(function (record) {
    if (normalizeCell_(record.Status) !== 'PROGRAMADA') return;
    agenda.push({
      key: normalizeCell_(record.MeetingUuid),
      at: new Date(record.StartAt),
      kind: 'Reunión',
      title: normalizeCell_(record.Title),
      owner: normalizeCell_(record.OrganizerName),
      // Una reunion no se marca como realizada: al pasar deja de ser pendiente.
      canBeOverdue: false
    });
  });

  return agenda.filter(function (item) {
    return item.key && !isNaN(item.at.getTime());
  }).sort(function (left, right) {
    return left.at.getTime() - right.at.getTime();
  });
}

function readTelegramSheet_(spreadsheet, name) {
  var sheet = spreadsheet.getSheetByName(name);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var values = sheet.getDataRange().getValues();
  var headers = values[0].map(String);
  return values.slice(1).map(function (row) {
    var record = {};
    headers.forEach(function (header, index) { record[header] = row[index]; });
    return record;
  });
}

function readTelegramPendingData_() {
  var spreadsheet = openConfiguredSpreadsheet_();
  return {
    agenda: readTelegramAgenda_(),
    orders: readApiRows_(spreadsheet, requireApiTable_('PEDIDOS')),
    purchases: readApiRows_(spreadsheet, requireApiTable_('COMPRAS')),
    products: readApiRows_(spreadsheet, requireApiTable_('ALMACEN'))
  };
}

function selectTelegramReminders_(agenda, now, sent) {
  var limit = now.getTime() + TRAIOT_TELEGRAM_REMINDER_MINUTES * 60000;
  return agenda.filter(function (item) {
    var at = item.at.getTime();
    return at >= now.getTime() && at <= limit && sent[item.key] !== at;
  });
}

function formatTelegramActivity_(item) {
  var when = Utilities.formatDate(item.at, TRAIOT_DEFAULT_CONFIG.timeZone, 'dd/MM HH:mm');
  return when + ' · ' + item.kind + (item.title ? ' · ' + item.title : '') +
    (item.owner ? ' (' + item.owner + ')' : '');
}

function buildTelegramSummary_(data, now) {
  var day = function (date) {
    return Utilities.formatDate(date, TRAIOT_DEFAULT_CONFIG.timeZone, 'yyyy-MM-dd');
  };
  var today = day(now);
  var overdue = data.agenda.filter(function (item) {
    return item.canBeOverdue && day(item.at) < today;
  });
  var current = data.agenda.filter(function (item) { return day(item.at) === today; });
  var orders = data.orders.filter(function (row) {
    return normalizeLookupValue_(row['ESTATUS PEDIDO']) === 'PENDIENTE APROBACION';
  });
  var purchases = data.purchases.filter(function (row) {
    return normalizeLookupValue_(row['ESTATUS COMPRA']) === 'EN CAMINO';
  });
  var lowStock = data.products.filter(function (row) {
    return calculateInventoryPurchaseNotice_(row.STOCK, row['STOCK MINIMO'], row['STOCK MAXIMO']) === 'REABASTECER';
  });

  var sections = [
    ['🔴 Actividades atrasadas', overdue.map(formatTelegramActivity_)],
    ['📅 Agenda de hoy', current.map(formatTelegramActivity_)],
    ['🧾 Pedidos por aprobar', orders.map(function (row) {
      return [row['ID PEDIDO'], row.NOMBRE, row['EQUIPOS A VENDER'] && row['EQUIPOS A VENDER'] + ' pza']
        .filter(Boolean).join(' · ');
    })],
    ['🚚 Compras en camino', purchases.map(function (row) {
      return [row['ID COMPRA'], row.NOMBRE, row.CANTIDAD && row.CANTIDAD + ' pza']
        .filter(Boolean).join(' · ');
    })],
    ['📦 Stock por reabastecer', lowStock.map(function (row) {
      return (row.NOMBRE || row['ID PRODUCTO']) + ' · quedan ' + (row.STOCK || 0) +
        ' (mínimo ' + row['STOCK MINIMO'] + ')';
    })]
  ].filter(function (section) { return section[1].length > 0; });

  var header = 'Pendientes TRAIOT · ' + Utilities.formatDate(now, TRAIOT_DEFAULT_CONFIG.timeZone, 'dd/MM/yyyy');
  if (sections.length === 0) return header + '\n\nSin pendientes. ✅';

  return header + '\n\n' + sections.map(function (section) {
    var lines = section[1].slice(0, TRAIOT_TELEGRAM_MAX_ITEMS).map(function (line) { return '• ' + line; });
    var rest = section[1].length - lines.length;
    if (rest > 0) lines.push('… y ' + rest + ' más');
    return section[0] + ' (' + section[1].length + ')\n' + lines.join('\n');
  }).join('\n\n');
}
