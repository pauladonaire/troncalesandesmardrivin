// ============================================================
// ARCHIVO GAS: AlertasVencimientos.gs  (tipo: Script de Apps Script)
// INSTRUCCIÓN: En el editor de GAS, crear un nuevo archivo de script
//              con el nombre "AlertasVencimientos" y pegar este contenido
//
// Alerta de vencimiento de tarifarios de Esquemas-Ingresos (etiquetas de
// ingreso en Drivin). Objetivo: eliminar la carga diferida con tarifas
// vencidas, avisando ANTES de que venza un tarifario y, si igual llega
// vencido sin actualizar, avisando para dar de alta una etiqueta de
// contingencia en el momento.
//
// Flujo:
//   1. Alerta PREVENTIVA (DIAS_AVISO_PREVIO días antes del vencimiento) →
//      al área Comercial, para que renueven la vigencia en Drivin o marquen
//      la fila como DESACTIVADO en output_tag3 si ya no corresponde.
//   2. Alerta CRÍTICA (el día del vencimiento, si nadie actualizó ni marcó
//      DESACTIVADO) → a Paula + Comercial, para dar de alta a mano en Drivin
//      la etiqueta de contingencia "{schema_name} - Tarifario vencido" y
//      poder cargar el viaje en el momento sin carga diferida.
//
// Se corre una vez por día vía trigger (ver setupTriggerVencimientosTarifarios).
// Cada alerta enviada queda registrada en la pestaña Log-Alertas-Vencimientos
// (mismo spreadsheet que Esquemas-Ingresos) para no mandar la misma alerta
// dos veces el mismo día si el script corre más de una vez.
//
// TEST_revisarVencimientosTarifarios() — para probar: relevanta y muestra en
// el log de ejecución qué se mandaría, SIN enviar mails ni tocar el log de
// envíos. Correr desde el editor (▶ Ejecutar) antes de instalar el trigger.
// ============================================================

// ── Configuración ─────────────────────────────────────────────────────────
var ALERTAS_TARIFARIO_SHEET_ID = CONFIG.SHEETS.OTROS_DATOS.id;                          // mismo spreadsheet "ExtensionTroncales-Datos"
var ALERTAS_TARIFARIO_TAB      = CONFIG.SHEETS.OTROS_DATOS.tabs.ESQUEMAS_INGRESOS;      // 'Esquemas-Ingresos'
var ALERTAS_TARIFARIO_LOG_TAB  = 'Log-Alertas-Vencimientos';
var ALERTAS_TARIFARIO_TIMEZONE = 'America/Argentina/Mendoza'; // Argentina es un único huso horario (GMT-3, sin DST) — misma hora que appsscript.json

var DIAS_AVISO_PREVIO = 15;

// ← completar con los emails reales antes de activar el trigger
var ALERTAS_TARIFARIO_EMAILS_COMERCIAL = [
  'comercial@andesmar.com.ar'
];
var ALERTAS_TARIFARIO_EMAIL_PAULA = 'pauladonaire@andesmar.com.ar';

// ── Punto de entrada diario (trigger) ────────────────────────────────────

/**
 * Relevanta Esquemas-Ingresos, detecta tarifarios que vencen en
 * DIAS_AVISO_PREVIO días o que vencen HOY, y manda las alertas
 * correspondientes (una por cliente+fecha de vencimiento, no una por fila).
 * Pensada para correr una vez por día vía trigger — ver
 * setupTriggerVencimientosTarifarios().
 */
function revisarVencimientosTarifarios() {
  asegurarHojaLogAlertasTarifario_();

  var grupos = relevarTarifariosPorVencer_();

  Object.keys(grupos.preventivos).forEach(function(clave) {
    var grupo = grupos.preventivos[clave];
    try {
      if (yaSeEnvioAlertaTarifario_('PREVENTIVA', grupo.schemaId, grupo.fechaVencimiento)) return;
      enviarAlertaPreventivaTarifario_(grupo);
    } catch(e) {
      console.error('Error mandando alerta PREVENTIVA de "' + grupo.schemaName + '": ' + e.message);
    }
  });

  Object.keys(grupos.criticos).forEach(function(clave) {
    var grupo = grupos.criticos[clave];
    try {
      if (yaSeEnvioAlertaTarifario_('CRITICA', grupo.schemaId, grupo.fechaVencimiento)) return;
      enviarAlertaCriticaTarifario_(grupo);
    } catch(e) {
      console.error('Error mandando alerta CRITICA de "' + grupo.schemaName + '": ' + e.message);
    }
  });
}

/**
 * Configura el disparador diario (08:00, hora Argentina) de
 * revisarVencimientosTarifarios. Ejecutar manualmente UNA SOLA VEZ desde el
 * editor GAS para instalarlo (o de nuevo si hay que reinstalarlo).
 */
function setupTriggerVencimientosTarifarios() {
  ScriptApp.getProjectTriggers().forEach(function(t) {
    if (t.getHandlerFunction() === 'revisarVencimientosTarifarios') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('revisarVencimientosTarifarios')
    .timeBased()
    .atHour(8)
    .everyDays(1)
    .create();
  console.log('Disparador diario de vencimientos de tarifarios configurado (08:00).');
}

/**
 * Diagnóstico manual: relevanta igual que revisarVencimientosTarifarios pero
 * NO manda mails ni toca el log de envíos — solo muestra en el log de
 * ejecución qué grupos (preventivos/críticos) se detectaron. Correr desde el
 * editor (▶ Ejecutar, con "TEST_revisarVencimientosTarifarios" seleccionada).
 */
function TEST_revisarVencimientosTarifarios() {
  var grupos = relevarTarifariosPorVencer_();

  console.log('Preventivos (' + DIAS_AVISO_PREVIO + ' días antes): ' + Object.keys(grupos.preventivos).length + ' grupo(s).');
  Object.keys(grupos.preventivos).forEach(function(k) {
    var g = grupos.preventivos[k];
    console.log(' - ' + g.schemaName + ' (schema_id=' + g.schemaId + ') vence ' + g.fechaVencimiento + ' — ' + g.items.length + ' concepto(s)');
  });

  console.log('Críticos (vencen HOY): ' + Object.keys(grupos.criticos).length + ' grupo(s).');
  Object.keys(grupos.criticos).forEach(function(k) {
    var g = grupos.criticos[k];
    console.log(' - ' + g.schemaName + ' (schema_id=' + g.schemaId + ') vence ' + g.fechaVencimiento + ' — ' + g.items.length + ' concepto(s)');
  });

  return grupos;
}

// ── Relevamiento y filtrado ───────────────────────────────────────────────

/**
 * Lee Esquemas-Ingresos y arma dos diccionarios de grupos (preventivos,
 * críticos), agrupados por schema_id + fecha de vencimiento — no por fila —
 * para no mandar un mail por cada concepto/ruta de un mismo cliente.
 */
function relevarTarifariosPorVencer_() {
  var rows = sheetsRead_(ALERTAS_TARIFARIO_SHEET_ID, ALERTAS_TARIFARIO_TAB + '!A:AA');
  var vacio = { preventivos: {}, criticos: {} };
  if (rows.length < 2) return vacio;

  var headers = rows[0];
  function idx(nombreCol) { return headers.indexOf(nombreCol); }

  var iSchemaId   = idx('schema_id');
  var iSchemaName = idx('schema_name');
  var iTipo       = idx('cost_schema_type');
  var iConceptoId = idx('cost_concept_id');
  var iConceptoNm = idx('cost_concept_name');
  var iCost       = idx('cost');
  var iTagDesde   = idx('output_tag');
  var iTagHasta   = idx('output_tag2');
  var iTag3       = idx('output_tag3');
  var iEtiqueta   = idx('cost_allocation_tags');

  var hoy = hoyMedianocheTarifario_();
  var preventivos = {};
  var criticos    = {};

  for (var i = 1; i < rows.length; i++) {
    var row = rows[i];

    var tipo = String(row[iTipo] || '').trim().toLowerCase();
    if (tipo !== 'revenue') continue;

    var tag3 = String(row[iTag3] || '').trim().toUpperCase();
    if (tag3.indexOf('DESACTIVADO') !== -1) continue;

    var conceptoNombre = String(row[iConceptoNm] || '');
    var etiqueta        = String(row[iEtiqueta] || '');
    if (/SINTARIFA|NOUSAR/i.test(conceptoNombre) || /SINTARIFA|NOUSAR/i.test(etiqueta)) continue;

    var fechaVenc = parsearFechaVencimientoTarifario_(row[iTagHasta]);
    if (!fechaVenc) continue; // vacía o formato no reconocido — se ignora sin romper la ejecución

    var dias = diasRestantesTarifario_(fechaVenc, hoy);
    if (dias !== DIAS_AVISO_PREVIO && dias !== 0) continue;

    var fechaISO = Utilities.formatDate(fechaVenc, ALERTAS_TARIFARIO_TIMEZONE, 'yyyy-MM-dd');
    var schemaId = String(row[iSchemaId] || '');
    var clave    = schemaId + '|' + fechaISO;

    var item = {
      conceptoId:     String(row[iConceptoId] || ''),
      conceptoNombre: conceptoNombre,
      etiqueta:       etiqueta,
      costo:          row[iCost] != null ? row[iCost] : '',
      vigenciaDesde:  String(row[iTagDesde] || ''),
      vigenciaHasta:  String(row[iTagHasta] || ''),
      fechaVencObj:   fechaVenc
    };

    var destino = (dias === DIAS_AVISO_PREVIO) ? preventivos : criticos;
    if (!destino[clave]) {
      destino[clave] = {
        schemaId:         schemaId,
        schemaName:       String(row[iSchemaName] || ''),
        fechaVencimiento: fechaISO,
        items:            []
      };
    }
    destino[clave].items.push(item);
  }

  return { preventivos: preventivos, criticos: criticos };
}

/**
 * Parsea output_tag2 (fecha de vencimiento) aceptando los 3 formatos mixtos
 * que puede tener la planilla: YYYY-MM-DD, DD-MM-YYYY, DD/MM/YYYY. Devuelve
 * un Date a medianoche, o null si está vacía o no matchea ningún formato
 * (nunca rompe la ejecución).
 */
function parsearFechaVencimientoTarifario_(valorCrudo) {
  var val = String(valorCrudo || '').trim();
  if (!val) return null;
  val = val.split(' ')[0]; // por si viene con hora pegada (ej. de una celda formateada como Date)

  var m;

  m = val.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/); // ISO: YYYY-MM-DD
  if (m) return fechaMedianocheTarifario_(Number(m[1]), Number(m[2]), Number(m[3]));

  m = val.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/); // DD-MM-YYYY
  if (m) return fechaMedianocheTarifario_(Number(m[3]), Number(m[2]), Number(m[1]));

  m = val.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); // DD/MM/YYYY
  if (m) return fechaMedianocheTarifario_(Number(m[3]), Number(m[2]), Number(m[1]));

  return null;
}

/** Fecha a medianoche (00:00:00) en el huso horario del proyecto (GMT-3, igual que Mendoza). */
function fechaMedianocheTarifario_(anio, mes, dia) {
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
  var d = new Date(anio, mes - 1, dia, 0, 0, 0, 0);
  return isNaN(d.getTime()) ? null : d;
}

/** "Hoy" a medianoche, en America/Argentina/Mendoza (GMT-3). */
function hoyMedianocheTarifario_() {
  var ahora = new Date();
  var anio = Number(Utilities.formatDate(ahora, ALERTAS_TARIFARIO_TIMEZONE, 'yyyy'));
  var mes  = Number(Utilities.formatDate(ahora, ALERTAS_TARIFARIO_TIMEZONE, 'MM'));
  var dia  = Number(Utilities.formatDate(ahora, ALERTAS_TARIFARIO_TIMEZONE, 'dd'));
  return fechaMedianocheTarifario_(anio, mes, dia);
}

/** Días de diferencia (fechaVencimiento − hoy), ambas a medianoche. */
function diasRestantesTarifario_(fechaVencimiento, hoy) {
  var MS_DIA = 24 * 60 * 60 * 1000;
  return Math.round((fechaVencimiento.getTime() - hoy.getTime()) / MS_DIA);
}

// ── Envío de alertas ──────────────────────────────────────────────────────

function enviarAlertaPreventivaTarifario_(grupo) {
  var fechaDisplay = Utilities.formatDate(grupo.items[0].fechaVencObj, ALERTAS_TARIFARIO_TIMEZONE, 'dd/MM/yyyy');
  var asunto = '[AVISO VENCIMIENTO TARIFARIO - 15 DÍAS] ' + grupo.schemaName + ' - Vence el ' + fechaDisplay;

  var cuerpo =
    '<p>Hola,</p>' +
    '<p>En <strong>' + DIAS_AVISO_PREVIO + ' días</strong> (' + fechaDisplay + ') vence la vigencia del tarifario de ' +
    '<strong>' + escaparHtmlTarifario_(grupo.schemaName) + '</strong> para ' + grupo.items.length + ' concepto(s)/ruta(s) en Drivin.</p>' +
    '<p>Por favor, antes de esa fecha:</p>' +
    '<ul>' +
      '<li>Actualizar la vigencia/tarifa en Drivin si el tarifario sigue activo, o</li>' +
      '<li>Si ya no corresponde renovarlo, marcar <strong>DESACTIVADO</strong> en la columna <code>output_tag3</code> de la fila correspondiente en Esquemas-Ingresos, para que no se vuelva a generar esta alerta.</li>' +
    '</ul>' +
    construirTablaConceptosTarifario_(grupo.items) +
    '<p style="color:#888;font-size:12px;margin-top:16px;">Aviso automático generado por Troncales.</p>';

  var destinatarios = ALERTAS_TARIFARIO_EMAILS_COMERCIAL;
  MailApp.sendEmail({ to: destinatarios.join(','), subject: asunto, htmlBody: cuerpo });
  registrarLogAlertaTarifario_('PREVENTIVA', grupo, destinatarios);
}

function enviarAlertaCriticaTarifario_(grupo) {
  var fechaDisplay = Utilities.formatDate(grupo.items[0].fechaVencObj, ALERTAS_TARIFARIO_TIMEZONE, 'dd/MM/yyyy');
  var etiquetaContingencia = grupo.schemaName + ' - Tarifario vencido';
  var asunto = '[URGENTE - TARIFARIO VENCIDO HOY] Crear etiqueta "' + etiquetaContingencia + '"';

  var cuerpo =
    '<p>Hola,</p>' +
    '<p>Hoy (' + fechaDisplay + ') venció la vigencia del tarifario de <strong>' + escaparHtmlTarifario_(grupo.schemaName) + '</strong> ' +
    'para ' + grupo.items.length + ' concepto(s)/ruta(s), y no fue actualizado ni marcado como <code>DESACTIVADO</code> en Esquemas-Ingresos.</p>' +
    '<p><strong>Acción requerida (Paula):</strong> dar de alta en Drivin, a la brevedad, la etiqueta de contingencia:</p>' +
    '<p style="font-size:16px;"><code>' + escaparHtmlTarifario_(etiquetaContingencia) + '</code></p>' +
    '<p>Esto permite cargar los viajes de este cliente en tiempo real antes de la salida, sin recurrir a la carga diferida con tarifas vencidas. Facturación/Comercial deben revisar luego los viajes imputados bajo esta etiqueta y reasignarlos a la etiqueta definitiva una vez regularizada la tarifa.</p>' +
    construirTablaConceptosTarifario_(grupo.items) +
    '<p style="color:#888;font-size:12px;margin-top:16px;">Aviso automático generado por Troncales.</p>';

  var destinatarios = [ALERTAS_TARIFARIO_EMAIL_PAULA].concat(ALERTAS_TARIFARIO_EMAILS_COMERCIAL);
  MailApp.sendEmail({ to: destinatarios.join(','), subject: asunto, htmlBody: cuerpo });
  registrarLogAlertaTarifario_('CRITICA', grupo, destinatarios);
}

function construirTablaConceptosTarifario_(items) {
  var filas = items.map(function(it) {
    return '<tr>' +
      '<td style="padding:6px 10px;border:1px solid #ddd;">'   + escaparHtmlTarifario_(it.conceptoId)        + '</td>' +
      '<td style="padding:6px 10px;border:1px solid #ddd;">'   + escaparHtmlTarifario_(it.conceptoNombre)    + '</td>' +
      '<td style="padding:6px 10px;border:1px solid #ddd;">'   + escaparHtmlTarifario_(it.etiqueta)          + '</td>' +
      '<td style="padding:6px 10px;border:1px solid #ddd;text-align:right;">' + escaparHtmlTarifario_(it.costo) + '</td>' +
      '<td style="padding:6px 10px;border:1px solid #ddd;">'   + escaparHtmlTarifario_(it.vigenciaDesde)     + '</td>' +
      '<td style="padding:6px 10px;border:1px solid #ddd;">'   + escaparHtmlTarifario_(it.vigenciaHasta)     + '</td>' +
    '</tr>';
  }).join('');

  return '<table style="border-collapse:collapse;width:100%;font-family:Arial,sans-serif;font-size:13px;">' +
    '<thead><tr style="background:#f0f0f0;">' +
      '<th style="padding:6px 10px;border:1px solid #ddd;text-align:left;">ID Concepto</th>' +
      '<th style="padding:6px 10px;border:1px solid #ddd;text-align:left;">Ruta / Concepto</th>' +
      '<th style="padding:6px 10px;border:1px solid #ddd;text-align:left;">Etiqueta (Drivin)</th>' +
      '<th style="padding:6px 10px;border:1px solid #ddd;text-align:right;">Tarifa</th>' +
      '<th style="padding:6px 10px;border:1px solid #ddd;text-align:left;">Vigencia Desde</th>' +
      '<th style="padding:6px 10px;border:1px solid #ddd;text-align:left;">Vence</th>' +
    '</tr></thead><tbody>' + filas + '</tbody></table>';
}

function escaparHtmlTarifario_(valor) {
  return String(valor == null ? '' : valor)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ── Log de envíos (deduplicación) ─────────────────────────────────────────

/** Crea la pestaña Log-Alertas-Vencimientos (con encabezados) si todavía no existe. */
function asegurarHojaLogAlertasTarifario_() {
  var token   = getServiceAccountToken_(['https://www.googleapis.com/auth/spreadsheets']);
  var urlMeta = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(ALERTAS_TARIFARIO_SHEET_ID) + '?fields=sheets.properties(title)';
  var respMeta = UrlFetchApp.fetch(urlMeta, { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
  var meta = JSON.parse(respMeta.getContentText());
  if (meta.error) throw new Error('asegurarHojaLogAlertasTarifario_: ' + JSON.stringify(meta.error));

  var existe = (meta.sheets || []).some(function(s) { return s.properties.title === ALERTAS_TARIFARIO_LOG_TAB; });
  if (existe) return;

  var urlBatch = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(ALERTAS_TARIFARIO_SHEET_ID) + ':batchUpdate';
  var respBatch = UrlFetchApp.fetch(urlBatch, {
    method:      'post',
    contentType: 'application/json',
    headers:     { Authorization: 'Bearer ' + token },
    payload:     JSON.stringify({ requests: [{ addSheet: { properties: { title: ALERTAS_TARIFARIO_LOG_TAB } } }] }),
    muteHttpExceptions: true
  });
  var dataBatch = JSON.parse(respBatch.getContentText());
  if (dataBatch.error) throw new Error('asegurarHojaLogAlertasTarifario_ (addSheet): ' + JSON.stringify(dataBatch.error));

  sheetsWrite_(ALERTAS_TARIFARIO_SHEET_ID, ALERTAS_TARIFARIO_LOG_TAB + '!A1:G1', [[
    'Fecha_Envio', 'Tipo_Alerta', 'schema_id', 'schema_name', 'Fecha_Vencimiento', 'Cantidad_Conceptos', 'Destinatarios'
  ]]);
}

/** True si ya se mandó esta misma alerta (mismo tipo+cliente+vencimiento) HOY. */
function yaSeEnvioAlertaTarifario_(tipoAlerta, schemaId, fechaVencimientoISO) {
  var rows = sheetsRead_(ALERTAS_TARIFARIO_SHEET_ID, ALERTAS_TARIFARIO_LOG_TAB + '!A:G');
  if (rows.length < 2) return false;

  var hoyStr = Utilities.formatDate(new Date(), ALERTAS_TARIFARIO_TIMEZONE, 'yyyy-MM-dd');
  for (var i = 1; i < rows.length; i++) {
    var fila = rows[i];
    var fechaEnvio = String(fila[0] || '').slice(0, 10); // guardado como ISO string — los primeros 10 chars son YYYY-MM-DD
    if (fechaEnvio === hoyStr &&
        String(fila[1]) === tipoAlerta &&
        String(fila[2]) === schemaId &&
        String(fila[4]) === fechaVencimientoISO) {
      return true;
    }
  }
  return false;
}

function registrarLogAlertaTarifario_(tipoAlerta, grupo, destinatarios) {
  sheetsAppend_(ALERTAS_TARIFARIO_SHEET_ID, ALERTAS_TARIFARIO_LOG_TAB + '!A:G', [[
    new Date().toISOString(),
    tipoAlerta,
    grupo.schemaId,
    grupo.schemaName,
    grupo.fechaVencimiento,
    grupo.items.length,
    destinatarios.join(', ')
  ]]);
}
