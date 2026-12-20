/**
 * Avisos de pendientes por Telegram.
 *
 * - Cada usuario vincula su Telegram desde TRAIOT y recibe en privado solo sus
 *   actividades: recordatorio 30 min antes y resumen personal a las 8:00.
 * - Si existe TELEGRAM_CHAT_ID, el resumen general (pedidos, compras, stock)
 *   se manda ademas a ese grupo.
 *
 * Script Properties:
 *   TELEGRAM_BOT_TOKEN  Token entregado por @BotFather. Nunca en el codigo.
 *   TELEGRAM_CHAT_ID    Opcional. Grupo que recibe el resumen general.
 *   TRAIOT_APP_URL      Opcional. URL de la app para enlazar el perfil.
 *
 * Los mensajes muestran actividad, cliente y hora. No incluyen telefonos,
 * correos ni el texto de cada actividad.
 */
var TRAIOT_TELEGRAM_SENT_PROPERTY = 'TRAIOT_TELEGRAM_SENT';
var TRAIOT_TELEGRAM_LINKS_PROPERTY = 'TRAIOT_TELEGRAM_LINKS';
var TRAIOT_TELEGRAM_CODES_PROPERTY = 'TRAIOT_TELEGRAM_LINK_CODES';
var TRAIOT_TELEGRAM_OFFSET_PROPERTY = 'TRAIOT_TELEGRAM_UPDATE_OFFSET';
var TRAIOT_TELEGRAM_BOT_PROPERTY = 'TRAIOT_TELEGRAM_BOT_USERNAME';
var TRAIOT_TELEGRAM_REMINDER_MINUTES = 30;
var TRAIOT_TELEGRAM_SUMMARY_HOUR = 8;
var TRAIOT_TELEGRAM_MAX_ITEMS = 15;
var TRAIOT_TELEGRAM_CODE_MINUTES = 15;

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

/** Paso 2: confirma que el token y el grupo funcionan. */
function probarTelegram() {
  assertTelegramOwner_();
  sendTelegramGroupMessage_('TRAIOT Manager: la conexión con Telegram funciona.');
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

/** Lista quienes tienen Telegram vinculado. */
function verVinculosTelegram() {
  assertTelegramOwner_();
  var links = readTelegramJson_(TRAIOT_TELEGRAM_LINKS_PROPERTY);
  console.log(JSON.stringify(Object.keys(links).map(function (userUuid) {
    return { usuario: links[userUuid].name || userUuid, desde: links[userUuid].linkedAt };
  }), null, 2));
  return links;
}

function enviarResumenTelegram() {
  assertTelegramOwner_();
  var now = new Date();
  var data = readTelegramPendingData_();
  var sent = 0;

  if (telegramGroupChatId_()) {
    sendTelegramGroupMessage_(buildTelegramSummary_(data, now));
  }

  var links = readTelegramJson_(TRAIOT_TELEGRAM_LINKS_PROPERTY);
  Object.keys(links).forEach(function (userUuid) {
    var message = buildTelegramPersonalSummary_(data.agenda, userUuid, now);
    if (message && sendTelegramToUser_(links, userUuid, message)) sent += 1;
  });
  writeTelegramJson_(TRAIOT_TELEGRAM_LINKS_PROPERTY, links);
  return { ok: true, sent: sent };
}

function enviarRecordatoriosTelegram() {
  assertTelegramOwner_();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return { ok: true, sent: 0 };

  try {
    // Completa las vinculaciones pendientes aunque nadie presione "verificar".
    try {
      processTelegramUpdatesUnlocked_();
    } catch (error) {
      console.warn('No se pudieron leer los mensajes del bot: ' + ((error && error.message) || error));
    }

    var now = new Date();
    var sent = readTelegramJson_(TRAIOT_TELEGRAM_SENT_PROPERTY);
    // Se olvidan las actividades que ya pasaron.
    Object.keys(sent).forEach(function (key) {
      if (sent[key] < now.getTime()) delete sent[key];
    });

    var links = readTelegramJson_(TRAIOT_TELEGRAM_LINKS_PROPERTY);
    var due = selectTelegramReminders_(readTelegramAgenda_(), now, sent, links);
    var delivered = 0;
    due.forEach(function (reminder) {
      // Se marca aunque falle, para no insistir cada 5 minutos con un chat roto.
      sent[reminder.key] = reminder.item.at.getTime();
      if (sendTelegramToUser_(links, reminder.userUuid, '⏰ Recordatorio\n' + formatTelegramActivity_(reminder.item, true))) {
        delivered += 1;
      }
    });
    writeTelegramJson_(TRAIOT_TELEGRAM_SENT_PROPERTY, sent);
    writeTelegramJson_(TRAIOT_TELEGRAM_LINKS_PROPERTY, links);
    return { ok: true, sent: delivered };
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

/* ---------- Vinculacion por usuario (llamadas desde apiRequest) ---------- */

function getTelegramLinkStatus_(user) {
  var userUuid = requireTelegramUserUuid_(user);
  var configured = isTelegramConfigured_();
  var links = readTelegramJson_(TRAIOT_TELEGRAM_LINKS_PROPERTY);
  return {
    configured: configured,
    linked: Boolean(links[userUuid] && links[userUuid].chatId),
    botUsername: configured ? telegramBotUsername_() : ''
  };
}

function startTelegramLink_(user) {
  var userUuid = requireTelegramUserUuid_(user);
  if (!isTelegramConfigured_()) throw new Error('Telegram no está configurado en TRAIOT.');
  var botUsername = telegramBotUsername_();
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    var now = Date.now();
    var codes = readTelegramJson_(TRAIOT_TELEGRAM_CODES_PROPERTY);
    Object.keys(codes).forEach(function (code) {
      if (codes[code].expiresAt < now || codes[code].userUuid === userUuid) delete codes[code];
    });
    var code = Utilities.getUuid().replace(/-/g, '').slice(0, 16);
    var expiresAt = now + TRAIOT_TELEGRAM_CODE_MINUTES * 60000;
    codes[code] = { userUuid: userUuid, expiresAt: expiresAt };
    writeTelegramJson_(TRAIOT_TELEGRAM_CODES_PROPERTY, codes);
    return {
      url: 'https://t.me/' + botUsername + '?start=' + code,
      expiresAt: new Date(expiresAt).toISOString()
    };
  } finally {
    lock.releaseLock();
  }
}

/** La app lo llama despues de que la persona presiona Iniciar en el bot. */
function checkTelegramLink_(user) {
  requireTelegramUserUuid_(user);
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    processTelegramUpdatesUnlocked_();
  } finally {
    lock.releaseLock();
  }
  return getTelegramLinkStatus_(user);
}

function unlinkTelegram_(user) {
  var userUuid = requireTelegramUserUuid_(user);
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var links = readTelegramJson_(TRAIOT_TELEGRAM_LINKS_PROPERTY);
    var link = links[userUuid];
    delete links[userUuid];
    writeTelegramJson_(TRAIOT_TELEGRAM_LINKS_PROPERTY, links);
    if (link && link.chatId) {
      try {
        callTelegram_('sendMessage', { chat_id: link.chatId, text: 'Desvinculaste este chat de TRAIOT. Ya no recibirás avisos aquí.' });
      } catch (error) {
        // El chat pudo haber bloqueado al bot; la desvinculacion ya quedo hecha.
      }
    }
  } finally {
    lock.releaseLock();
  }
  return getTelegramLinkStatus_(user);
}

/** Lee los mensajes nuevos del bot: "/start CODIGO" vincula y "/stop" desvincula. */
function processTelegramUpdatesUnlocked_() {
  if (!isTelegramConfigured_()) return { linked: 0 };
  var properties = PropertiesService.getScriptProperties();
  var offset = Number(properties.getProperty(TRAIOT_TELEGRAM_OFFSET_PROPERTY) || 0);
  var updates = callTelegram_('getUpdates', offset ? { offset: offset, timeout: 0 } : { timeout: 0 }) || [];
  if (!updates.length) return { linked: 0 };

  var now = Date.now();
  var codes = readTelegramJson_(TRAIOT_TELEGRAM_CODES_PROPERTY);
  var links = readTelegramJson_(TRAIOT_TELEGRAM_LINKS_PROPERTY);
  var names = null;
  var linked = 0;
  var nextOffset = offset;

  updates.forEach(function (update) {
    nextOffset = Math.max(nextOffset, Number(update.update_id) + 1);
    var message = update.message;
    if (!message || !message.chat || message.chat.type !== 'private') return;
    var chatId = String(message.chat.id);
    var text = normalizeCell_(message.text);

    if (/^\/stop\b/i.test(text)) {
      Object.keys(links).forEach(function (userUuid) {
        if (String(links[userUuid].chatId) === chatId) delete links[userUuid];
      });
      replyTelegramSafely_(chatId, 'Listo, ya no recibirás avisos de TRAIOT en este chat.');
      return;
    }

    var match = /^\/start(?:@\w+)?\s+([A-Za-z0-9_-]+)$/.exec(text);
    if (!match) {
      if (/^\/start\b/i.test(text)) {
        replyTelegramSafely_(chatId, 'Para recibir tus avisos, abre TRAIOT, toca la campana y elige "Recibir avisos en Telegram".');
      }
      return;
    }

    var entry = codes[match[1]];
    if (!entry || entry.expiresAt < now) {
      replyTelegramSafely_(chatId, 'Este enlace ya venció. Genera uno nuevo desde TRAIOT.');
      return;
    }
    delete codes[match[1]];
    // Un chat solo puede pertenecer a un usuario.
    Object.keys(links).forEach(function (userUuid) {
      if (String(links[userUuid].chatId) === chatId) delete links[userUuid];
    });
    if (!names) names = readTelegramUserNames_();
    var name = names[entry.userUuid] || '';
    links[entry.userUuid] = { chatId: chatId, name: name, linkedAt: new Date(now).toISOString() };
    linked += 1;
    replyTelegramSafely_(chatId, '✅ Listo' + (name ? ', ' + name : '') +
      '. Aquí recibirás tus recordatorios de TRAIOT 30 minutos antes de cada actividad y tu agenda a las 8:00.\nEscribe /stop para dejar de recibirlos.');
  });

  writeTelegramJson_(TRAIOT_TELEGRAM_CODES_PROPERTY, codes);
  writeTelegramJson_(TRAIOT_TELEGRAM_LINKS_PROPERTY, links);
  properties.setProperty(TRAIOT_TELEGRAM_OFFSET_PROPERTY, String(nextOffset));
  return { linked: linked };
}

function requireTelegramUserUuid_(user) {
  var userUuid = normalizeCell_(user && user.userUuid).toLowerCase();
  if (!userUuid) throw new Error('Inicia sesión para configurar Telegram.');
  return userUuid;
}

/* ---------- Envio ---------- */

function isTelegramConfigured_() {
  var token = String(PropertiesService.getScriptProperties().getProperty('TELEGRAM_BOT_TOKEN') || '').trim();
  return /^\d+:[A-Za-z0-9_-]+$/.test(token);
}

function telegramBotUsername_() {
  var properties = PropertiesService.getScriptProperties();
  var cached = properties.getProperty(TRAIOT_TELEGRAM_BOT_PROPERTY);
  if (cached) return cached;
  var username = normalizeCell_((callTelegram_('getMe', {}) || {}).username);
  if (!username) throw new Error('No fue posible identificar el bot de Telegram.');
  properties.setProperty(TRAIOT_TELEGRAM_BOT_PROPERTY, username);
  return username;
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

function telegramGroupChatId_() {
  return normalizeCell_(PropertiesService.getScriptProperties().getProperty('TELEGRAM_CHAT_ID'));
}

function sendTelegramGroupMessage_(text) {
  var chatId = telegramGroupChatId_();
  if (!chatId) throw new Error('Falta la Script Property TELEGRAM_CHAT_ID.');
  callTelegram_('sendMessage', { chat_id: chatId, text: String(text).slice(0, 4096) });
}

/**
 * Envia a un usuario vinculado. Si la persona bloqueo el bot o borro el chat,
 * se quita el vinculo (en el objeto links recibido) y se sigue con los demas.
 */
function sendTelegramToUser_(links, userUuid, text) {
  var link = links[userUuid];
  if (!link || !link.chatId) return false;
  try {
    callTelegram_('sendMessage', { chat_id: link.chatId, text: String(text).slice(0, 4096) });
    return true;
  } catch (error) {
    var reason = String((error && error.message) || error);
    if (/blocked|chat not found|deactivated|Forbidden/i.test(reason)) delete links[userUuid];
    console.warn('No se pudo avisar por Telegram a ' + (link.name || userUuid) + ': ' + reason);
    return false;
  }
}

function replyTelegramSafely_(chatId, text) {
  try {
    callTelegram_('sendMessage', { chat_id: chatId, text: text });
  } catch (error) {
    console.warn('No se pudo responder en Telegram: ' + ((error && error.message) || error));
  }
}

function readTelegramJson_(name) {
  try {
    var value = JSON.parse(PropertiesService.getScriptProperties().getProperty(name) || '{}');
    return value && typeof value === 'object' ? value : {};
  } catch (error) {
    return {};
  }
}

function writeTelegramJson_(name, value) {
  PropertiesService.getScriptProperties().setProperty(name, JSON.stringify(value));
}

/* ---------- Agenda ---------- */

function readTelegramUserNames_() {
  var names = {};
  readAuthUsers_(openConfiguredSpreadsheet_()).forEach(function (user) {
    names[normalizeCell_(user._uuid).toLowerCase()] = normalizeCell_(user.UserName);
  });
  return names;
}

/** Llamadas, visitas, correos, WhatsApp, seguimientos y reuniones abiertos. */
function readTelegramAgenda_() {
  var spreadsheet = openConfiguredSpreadsheet_();
  var names = {};
  readAuthUsers_(spreadsheet).forEach(function (user) {
    names[normalizeCell_(user._uuid).toLowerCase()] = normalizeCell_(user.UserName);
  });
  var labels = { LLAMADA: 'Llamada', VISITA: 'Visita', EMAIL: 'Correo', WHATSAPP: 'WhatsApp', SEGUIMIENTO: 'Seguimiento' };
  var agenda = [];

  readTelegramSheet_(spreadsheet, TRAIOT_COMMUNICATIONS_SHEET).forEach(function (record) {
    // Las invitaciones de reuniones ya aparecen como la reunion misma.
    if (normalizeCell_(record.EntityTable) === 'Reuniones') return;
    if (['PROGRAMADO', 'ABIERTO'].indexOf(normalizeCell_(record.Status)) < 0) return;
    var ownerUuid = normalizeCell_(record.CreatedByUuid).toLowerCase();
    agenda.push({
      key: normalizeCell_(record.CommunicationUuid),
      at: new Date(record.ScheduledAt),
      kind: labels[normalizeCell_(record.Channel)] || 'Actividad',
      title: normalizeCell_(record.EntityTitle),
      owner: names[ownerUuid] || '',
      recipients: ownerUuid ? [ownerUuid] : [],
      entityTable: normalizeCell_(record.EntityTable),
      entityUuid: normalizeCell_(record.EntityUuid),
      canBeOverdue: true
    });
  });

  readTelegramSheet_(spreadsheet, TRAIOT_MEETINGS_SHEET).forEach(function (record) {
    if (normalizeCell_(record.Status) !== 'PROGRAMADA') return;
    var recipients = [normalizeCell_(record.OrganizerUuid).toLowerCase()];
    try {
      recipients = recipients.concat(JSON.parse(normalizeCell_(record.ParticipantUuids) || '[]'));
    } catch (error) {
      // Lista de participantes ilegible: se avisa solo a quien organiza.
    }
    agenda.push({
      key: normalizeCell_(record.MeetingUuid),
      at: new Date(record.StartAt),
      kind: 'Reunión',
      title: normalizeCell_(record.Title),
      owner: normalizeCell_(record.OrganizerName),
      recipients: uniqueTelegramUuids_(recipients),
      entityTable: '',
      entityUuid: '',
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

function uniqueTelegramUuids_(values) {
  var seen = {};
  return values.map(function (value) { return normalizeCell_(value).toLowerCase(); }).filter(function (value) {
    if (!value || seen[value]) return false;
    seen[value] = true;
    return true;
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

/** Un recordatorio por actividad y por persona vinculada, una sola vez. */
function selectTelegramReminders_(agenda, now, sent, links) {
  var limit = now.getTime() + TRAIOT_TELEGRAM_REMINDER_MINUTES * 60000;
  var reminders = [];
  agenda.forEach(function (item) {
    var at = item.at.getTime();
    if (at < now.getTime() || at > limit) return;
    (item.recipients || []).forEach(function (userUuid) {
      var key = item.key + '|' + userUuid;
      if (!links[userUuid] || sent[key] === at) return;
      reminders.push({ key: key, item: item, userUuid: userUuid });
    });
  });
  return reminders;
}

function telegramProfileUrl_(item) {
  if (item.entityTable !== 'CLIENTES' && item.entityTable !== 'Gestion Clientes') return '';
  if (!item.entityUuid) return '';
  var base = normalizeCell_(PropertiesService.getScriptProperties().getProperty('TRAIOT_APP_URL')).split('#')[0];
  if (!/^https:\/\//.test(base)) return '';
  return base + '#/tablas/' + encodeURIComponent(item.entityTable) + '/' + encodeURIComponent(item.entityUuid);
}

function formatTelegramActivity_(item, personal) {
  var when = Utilities.formatDate(item.at, TRAIOT_DEFAULT_CONFIG.timeZone, 'dd/MM HH:mm');
  var line = when + ' · ' + item.kind + (item.title ? ' · ' + item.title : '');
  if (!personal) return line + (item.owner ? ' (' + item.owner + ')' : '');
  var url = telegramProfileUrl_(item);
  return line + (url ? '\nVer perfil: ' + url : '');
}

function buildTelegramPersonalSummary_(agenda, userUuid, now) {
  var day = function (date) {
    return Utilities.formatDate(date, TRAIOT_DEFAULT_CONFIG.timeZone, 'yyyy-MM-dd');
  };
  var today = day(now);
  var mine = agenda.filter(function (item) { return (item.recipients || []).indexOf(userUuid) >= 0; });
  var overdue = mine.filter(function (item) { return item.canBeOverdue && day(item.at) < today; });
  var current = mine.filter(function (item) { return day(item.at) === today; });
  if (!overdue.length && !current.length) return '';

  var format = function (item) { return formatTelegramActivity_(item, false); };
  var sections = [
    ['🔴 Atrasadas', overdue.map(format)],
    ['📅 Tu agenda de hoy', current.map(format)]
  ].filter(function (section) { return section[1].length > 0; });

  return 'Tus pendientes TRAIOT · ' + Utilities.formatDate(now, TRAIOT_DEFAULT_CONFIG.timeZone, 'dd/MM/yyyy') +
    '\n\n' + sections.map(formatTelegramSection_).join('\n\n');
}

function formatTelegramSection_(section) {
  var lines = section[1].slice(0, TRAIOT_TELEGRAM_MAX_ITEMS).map(function (line) { return '• ' + line; });
  var rest = section[1].length - lines.length;
  if (rest > 0) lines.push('… y ' + rest + ' más');
  return section[0] + ' (' + section[1].length + ')\n' + lines.join('\n');
}

function buildTelegramSummary_(data, now) {
  var day = function (date) {
    return Utilities.formatDate(date, TRAIOT_DEFAULT_CONFIG.timeZone, 'yyyy-MM-dd');
  };
  var today = day(now);
  var format = function (item) { return formatTelegramActivity_(item, false); };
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
    ['🔴 Actividades atrasadas', overdue.map(format)],
    ['📅 Agenda de hoy', current.map(format)],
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

  return header + '\n\n' + sections.map(formatTelegramSection_).join('\n\n');
}
