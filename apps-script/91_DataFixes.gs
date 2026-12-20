/**
 * Correcciones puntuales de datos. Cada funcion es idempotente y solo la
 * cuenta propietaria puede ejecutarla desde el editor de Apps Script.
 */

var TRAIOT_PIONEERX100_SPEC = Object.freeze({
  dimensions: '105.7 mm × 57.6 mm × 16.8 mm (4.16″ × 2.26″ × 0.66″)',
  weightGrams: 55,
  waterproof: 'Impermeable: estándar IP4, opcional IP67.'
});

/**
 * Corrige la ficha del PioneerX 100 en MATRIZ DISPOSITIVOS con los datos
 * oficiales de TOPFLYtech (topflytech.com/es/pioneerx-100-4g-cat-1/).
 */
function corregirFichaPioneerX100() {
  assertOwner_();
  var result = fixPioneerX100Spec_(openConfiguredSpreadsheet_(), new Date().toISOString());
  console.log(JSON.stringify(result, null, 2));
  return result;
}

function fixPioneerX100Spec_(spreadsheet, now) {
  var schemaTable = requireApiTable_('MATRIZ DISPOSITIVOS');
  var sheet = requireApiSheet_(spreadsheet, schemaTable);
  var values = sheet.getDataRange().getValues();
  var headers = values[0].map(String);
  var column = function (name) {
    var index = headers.indexOf(name);
    if (index < 0) throw new Error('Falta la columna ' + name + ' en MATRIZ DISPOSITIVOS.');
    return index;
  };
  var modelColumn = column('Modelo');
  var rowIndexes = [];

  for (var index = 1; index < values.length; index += 1) {
    var model = normalizeCell_(values[index][modelColumn]).replace(/\s+/g, '').toUpperCase();
    if (model === 'PIONEERX100') rowIndexes.push(index);
  }
  if (rowIndexes.length === 0) {
    throw new Error('No se encontro el modelo PioneerX 100 en MATRIZ DISPOSITIVOS.');
  }

  var updates = {
    Dimensiones: TRAIOT_PIONEERX100_SPEC.dimensions,
    Peso_g: TRAIOT_PIONEERX100_SPEC.weightGrams
  };

  rowIndexes.forEach(function (rowIndex) {
    var row = values[rowIndex];
    var comment = normalizeCell_(row[column('Comentario')]);
    var nextComment = /impermeable|IP67/i.test(comment)
      ? comment
      : [comment, TRAIOT_PIONEERX100_SPEC.waterproof].filter(Boolean).join('\n');
    var rowUpdates = Object.assign({}, updates, { Comentario: nextComment });

    Object.keys(rowUpdates).forEach(function (name) {
      sheet.getRange(rowIndex + 1, column(name) + 1).setValue(rowUpdates[name]);
    });
    if (headers.indexOf('_updatedAt') >= 0) {
      sheet.getRange(rowIndex + 1, column('_updatedAt') + 1).setValue(now);
    }
  });
  SpreadsheetApp.flush();

  return {
    ok: true,
    rowsUpdated: rowIndexes.length,
    dimensions: TRAIOT_PIONEERX100_SPEC.dimensions,
    weightGrams: TRAIOT_PIONEERX100_SPEC.weightGrams
  };
}
