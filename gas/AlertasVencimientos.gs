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

// Sincronizado con los emails reales ya cargados en el Script en producción
// (este archivo había quedado desactualizado con un placeholder único).
var ALERTAS_TARIFARIO_EMAILS_COMERCIAL = [
  'ivanguirin@andesmar.com.ar',
  'matiasgramajo@andesmar.com.ar',
  'lucianazumer@andesmar.com.ar',
  'emilianoderosas@andesmar.com.ar',
  'luispesci@andesmar.com.ar',
  'flaviorojas@andesmar.com.ar'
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

/**
 * Diagnóstico manual: foto general de cómo están HOY los tarifarios de
 * Esquemas-Ingresos — no solo los que vencen en exactamente 15 días o
 * exactamente hoy (eso lo muestra TEST_revisarVencimientosTarifarios), sino
 * un panorama completo: cuántos ya vencieron, cuántos vencen pronto,
 * cuántos están vigentes, y cuántas filas se excluyeron y por qué. Agrupa
 * por cliente (schema_id), no por fila. Correr desde el editor
 * (▶ Ejecutar, con "TEST_estadoGeneralTarifarios" seleccionada).
 */
function TEST_estadoGeneralTarifarios() {
  var rows = sheetsRead_(ALERTAS_TARIFARIO_SHEET_ID, ALERTAS_TARIFARIO_TAB + '!A:AA');
  if (rows.length < 2) { console.log('Esquemas-Ingresos vacío.'); return; }

  var headers = rows[0];
  function idx(nombreCol) { return headers.indexOf(nombreCol); }
  var iSchemaId   = idx('schema_id');
  var iSchemaName = idx('schema_name');
  var iTipo       = idx('cost_schema_type');
  var iConceptoNm = idx('cost_concept_name');
  var iTagHasta   = idx('output_tag2');
  var iTag3       = idx('output_tag3');
  var iEtiqueta   = idx('cost_allocation_tags');

  var hoy = hoyMedianocheTarifario_();

  var excluidosNoRevenue       = 0;
  var excluidosDesactivado     = 0;
  var excluidosSinTarifaNoUsar = 0;
  var sinFechaReconocible      = 0;

  var baldes = { vencidos: {}, vence_0_15: {}, vence_16_30: {}, vigentes_lejanos: {} };

  for (var i = 1; i < rows.length; i++) {
    var row = rows[i];

    var tipo = String(row[iTipo] || '').trim().toLowerCase();
    if (tipo !== 'revenue') { excluidosNoRevenue++; continue; }

    var tag3 = String(row[iTag3] || '').trim().toUpperCase();
    if (tag3.indexOf('DESACTIVADO') !== -1) { excluidosDesactivado++; continue; }

    var conceptoNombre = String(row[iConceptoNm] || '');
    var etiqueta = String(row[iEtiqueta] || '');
    if (/SINTARIFA|NOUSAR/i.test(conceptoNombre) || /SINTARIFA|NOUSAR/i.test(etiqueta)) { excluidosSinTarifaNoUsar++; continue; }

    var fechaVenc = parsearFechaVencimientoTarifario_(row[iTagHasta]);
    if (!fechaVenc) { sinFechaReconocible++; continue; }

    var dias       = diasRestantesTarifario_(fechaVenc, hoy);
    var schemaId   = String(row[iSchemaId]   || '');
    var schemaName = String(row[iSchemaName] || '');

    var balde;
    if (dias < 0)        balde = 'vencidos';
    else if (dias <= 15) balde = 'vence_0_15';
    else if (dias <= 30) balde = 'vence_16_30';
    else                 balde = 'vigentes_lejanos';

    if (!baldes[balde][schemaId]) baldes[balde][schemaId] = { schemaName: schemaName, count: 0 };
    baldes[balde][schemaId].count++;
  }

  function resumen(balde, titulo) {
    var ids = Object.keys(baldes[balde]);
    var totalConceptos = ids.reduce(function(acc, id) { return acc + baldes[balde][id].count; }, 0);
    console.log(titulo + ': ' + ids.length + ' cliente(s), ' + totalConceptos + ' concepto(s) en total.');
    ids.forEach(function(id) {
      var c = baldes[balde][id];
      console.log('   - ' + c.schemaName + ' (schema_id=' + id + '): ' + c.count + ' concepto(s)');
    });
  }

  console.log('=== Estado general de tarifarios — ' + Utilities.formatDate(new Date(), ALERTAS_TARIFARIO_TIMEZONE, 'dd/MM/yyyy HH:mm') + ' ===');
  resumen('vencidos',         'YA VENCIDOS');
  resumen('vence_0_15',       'Vencen en los próximos 15 días');
  resumen('vence_16_30',      'Vencen entre 16 y 30 días');
  resumen('vigentes_lejanos', 'Vigentes (vencen en más de 30 días)');
  console.log('--- Excluidos del relevamiento ---');
  console.log('No son "revenue": ' + excluidosNoRevenue);
  console.log('Marcados DESACTIVADO: ' + excluidosDesactivado);
  console.log('SINTARIFA/NOUSAR: ' + excluidosSinTarifaNoUsar);
  console.log('Sin fecha de vencimiento reconocible: ' + sinFechaReconocible);
}

/**
 * Diagnóstico manual: manda a tu propio email (ALERTAS_TARIFARIO_EMAIL_PAULA)
 * un ejemplo de cada tipo de alerta (preventiva y crítica) con datos de
 * prueba — para ver el diseño real en la bandeja de entrada sin depender de
 * que haya un tarifario real venciendo justo hoy o en 15 días. NO toca el
 * log de envíos (Log-Alertas-Vencimientos) ni manda nada a Comercial — se
 * puede correr las veces que haga falta. Correr desde el editor
 * (▶ Ejecutar, con "TEST_enviarMailesDePrueba" seleccionada).
 */
function TEST_enviarMailesDePrueba() {
  var fechaPrueba = new Date();
  var fechaISO    = Utilities.formatDate(fechaPrueba, ALERTAS_TARIFARIO_TIMEZONE, 'yyyy-MM-dd');

  var grupoPrueba = {
    schemaId:         'PRUEBA',
    schemaName:       'CLIENTE DE PRUEBA (no es real)',
    fechaVencimiento: fechaISO,
    items: [
      { conceptoId: '999', conceptoNombre: 'MENDOZA - BUENOS AIRES (ejemplo)', etiqueta: 'ETIQUETA-EJEMPLO', costo: 123456.78, vigenciaDesde: '2026-01-01', vigenciaHasta: fechaISO, fechaVencObj: fechaPrueba },
      { conceptoId: '998', conceptoNombre: 'SAN LUIS - MENDOZA (ejemplo)',     etiqueta: 'ETIQUETA-EJEMPLO', costo: 98765.43,  vigenciaDesde: '2026-01-01', vigenciaHasta: fechaISO, fechaVencObj: fechaPrueba }
    ]
  };

  var preventiva = construirAlertaPreventivaTarifario_(grupoPrueba);
  var critica    = construirAlertaCriticaTarifario_(grupoPrueba);

  MailApp.sendEmail({ to: ALERTAS_TARIFARIO_EMAIL_PAULA, subject: '[PRUEBA] ' + preventiva.asunto, htmlBody: preventiva.cuerpo });
  MailApp.sendEmail({ to: ALERTAS_TARIFARIO_EMAIL_PAULA, subject: '[PRUEBA] ' + critica.asunto,    htmlBody: critica.cuerpo });

  console.log('2 mails de prueba (preventiva + crítica) enviados a ' + ALERTAS_TARIFARIO_EMAIL_PAULA + '. No se tocó el log de envíos ni se mandó nada a Comercial.');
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
  var email = construirAlertaPreventivaTarifario_(grupo);
  var destinatarios = ALERTAS_TARIFARIO_EMAILS_COMERCIAL;
  MailApp.sendEmail({ to: destinatarios.join(','), subject: email.asunto, htmlBody: email.cuerpo });
  registrarLogAlertaTarifario_('PREVENTIVA', grupo, destinatarios);
}

/** Arma asunto+cuerpo de la alerta preventiva SIN enviar nada — separado para poder probarlo (ver TEST_enviarMailesDePrueba). */
function construirAlertaPreventivaTarifario_(grupo) {
  var fechaDisplay = Utilities.formatDate(grupo.items[0].fechaVencObj, ALERTAS_TARIFARIO_TIMEZONE, 'dd/MM/yyyy');
  var asunto = '[AVISO VENCIMIENTO TARIFARIO - 15 DÍAS] ' + grupo.schemaName + ' - Vence el ' + fechaDisplay;

  var kpiBox =
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 16px 0;">' +
      '<tr><td style="background-color:#fff7ed;border:1px solid #fed7aa;border-radius:6px;padding:14px;text-align:center;">' +
        '<span style="display:block;font-size:22px;font-weight:bold;color:#c2410c;">' + DIAS_AVISO_PREVIO + ' días</span>' +
        '<span style="display:block;font-size:11px;font-weight:bold;color:#9a3412;text-transform:uppercase;margin-top:2px;letter-spacing:0.5px;">Para el vencimiento (' + fechaDisplay + ')</span>' +
      '</td></tr>' +
    '</table>';

  var contenido =
    '<p style="margin:0 0 12px 0;">Hola,</p>' +
    '<p style="margin:0 0 16px 0;">En <strong>' + DIAS_AVISO_PREVIO + ' días</strong> vence la vigencia del tarifario de ' +
    '<strong>' + escaparHtmlTarifario_(grupo.schemaName) + '</strong> para ' + grupo.items.length + ' concepto(s)/ruta(s) en Drivin.</p>' +
    kpiBox +
    '<div style="background-color:#f4f8fb;border-left:4px solid #0088CE;padding:16px;border-radius:0 6px 6px 0;margin-bottom:20px;">' +
      '<p style="margin:0 0 10px 0;font-size:14px;font-weight:bold;color:#003B7A;">Antes de esa fecha:</p>' +
      '<ul style="margin:0;padding-left:20px;font-size:13px;line-height:1.6;color:#334155;">' +
        '<li style="margin-bottom:6px;">Actualizar la vigencia/tarifa en Drivin si el tarifario sigue activo, o</li>' +
        '<li style="margin-bottom:0;">Si ya no corresponde renovarlo, marcar <strong>DESACTIVADO</strong> en la columna <code>output_tag3</code> de la fila correspondiente en Esquemas-Ingresos, para que no se vuelva a generar esta alerta.</li>' +
      '</ul>' +
    '</div>' +
    construirTablaConceptosTarifario_(grupo.items);

  var cuerpo = plantillaEmailTarifario_('AVISO DE VENCIMIENTO · 15 DÍAS', grupo.schemaName, contenido);
  return { asunto: asunto, cuerpo: cuerpo };
}

function enviarAlertaCriticaTarifario_(grupo) {
  var email = construirAlertaCriticaTarifario_(grupo);
  var destinatarios = [ALERTAS_TARIFARIO_EMAIL_PAULA].concat(ALERTAS_TARIFARIO_EMAILS_COMERCIAL);
  MailApp.sendEmail({ to: destinatarios.join(','), subject: email.asunto, htmlBody: email.cuerpo });
  registrarLogAlertaTarifario_('CRITICA', grupo, destinatarios);
}

/** Arma asunto+cuerpo de la alerta crítica SIN enviar nada — separado para poder probarlo (ver TEST_enviarMailesDePrueba). */
function construirAlertaCriticaTarifario_(grupo) {
  var fechaDisplay = Utilities.formatDate(grupo.items[0].fechaVencObj, ALERTAS_TARIFARIO_TIMEZONE, 'dd/MM/yyyy');
  var etiquetaContingencia = grupo.schemaName + ' - Tarifario vencido';
  var asunto = '[URGENTE - TARIFARIO VENCIDO HOY] Crear etiqueta "' + etiquetaContingencia + '"';

  var kpiBox =
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 16px 0;">' +
      '<tr><td style="background-color:#fef2f2;border:1px solid #fecaca;border-radius:6px;padding:14px;text-align:center;">' +
        '<span style="display:block;font-size:22px;font-weight:bold;color:#b91c1c;">VENCIDO HOY</span>' +
        '<span style="display:block;font-size:11px;font-weight:bold;color:#991b1b;text-transform:uppercase;margin-top:2px;letter-spacing:0.5px;">' + fechaDisplay + '</span>' +
      '</td></tr>' +
    '</table>';

  var contenido =
    '<p style="margin:0 0 12px 0;">Hola,</p>' +
    '<p style="margin:0 0 16px 0;">Hoy venció la vigencia del tarifario de <strong>' + escaparHtmlTarifario_(grupo.schemaName) + '</strong> ' +
    'para ' + grupo.items.length + ' concepto(s)/ruta(s), y no fue actualizado ni marcado como <code>DESACTIVADO</code> en Esquemas-Ingresos.</p>' +
    kpiBox +
    '<div style="background-color:#fef2f2;border-left:4px solid #b91c1c;padding:16px;border-radius:0 6px 6px 0;margin-bottom:20px;">' +
      '<p style="margin:0 0 10px 0;font-size:14px;font-weight:bold;color:#991b1b;">Acción requerida (Paula):</p>' +
      '<p style="margin:0 0 10px 0;font-size:13px;color:#334155;">Dar de alta en Drivin, a la brevedad, la etiqueta de contingencia:</p>' +
      '<p style="margin:0;font-size:16px;font-weight:bold;color:#003B7A;">' + escaparHtmlTarifario_(etiquetaContingencia) + '</p>' +
    '</div>' +
    '<p style="margin:0 0 20px 0;font-size:13px;color:#334155;">Esto permite cargar los viajes de este cliente en tiempo real antes de la salida, sin recurrir a la carga diferida con tarifas vencidas. Facturación/Comercial deben revisar luego los viajes imputados bajo esta etiqueta y reasignarlos a la etiqueta definitiva una vez regularizada la tarifa.</p>' +
    construirTablaConceptosTarifario_(grupo.items);

  var cuerpo = plantillaEmailTarifario_('TARIFARIO VENCIDO · ACCIÓN INMEDIATA', grupo.schemaName, contenido);
  return { asunto: asunto, cuerpo: cuerpo };
}

// Plantilla visual compartida (colores/tipografía Andesmar Cargas — azul
// #003B7A y celeste #0088CE) para los mails de este módulo. Sin logo ni
// botón de link: solo formato institucional.
function plantillaEmailTarifario_(etiquetaBanner, tituloBanner, contenidoHtml) {
  return '' +
  '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f0f4f8;padding:20px 10px;font-family:Arial,Helvetica,sans-serif;color:#1f2937;">' +
    '<tr><td align="center">' +
      '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:640px;background-color:#ffffff;border-radius:8px;overflow:hidden;border:1px solid #d9e2ec;">' +

        '<tr><td style="background-color:#ffffff;padding:16px 24px;border-bottom:3px solid #0088CE;">' +
          '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>' +
            '<td align="left" valign="middle" style="font-family:Arial,sans-serif;font-size:16px;font-weight:bold;color:#003B7A;">ANDESMAR CARGAS</td>' +
            '<td align="right" valign="middle" style="font-size:11px;font-weight:bold;color:#0088CE;text-transform:uppercase;letter-spacing:0.5px;">Operaciones · Tarifarios</td>' +
          '</tr></table>' +
        '</td></tr>' +

        '<tr><td style="background-color:#003B7A;padding:20px 24px;color:#ffffff;">' +
          '<p style="margin:0;font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#7CC4FA;">' + escaparHtmlTarifario_(etiquetaBanner) + '</p>' +
          '<h1 style="margin:6px 0 0 0;font-size:20px;font-weight:bold;color:#ffffff;">' + escaparHtmlTarifario_(tituloBanner) + '</h1>' +
        '</td></tr>' +

        '<tr><td style="padding:24px;font-size:14px;line-height:1.5;color:#334155;">' + contenidoHtml + '</td></tr>' +

        '<tr><td style="background-color:#003B7A;padding:14px 24px;font-size:12px;color:#cbd5e1;text-align:center;">' +
          'Aviso automático generado por Troncales.' +
        '</td></tr>' +

      '</table>' +
    '</td></tr>' +
  '</table>';
}

function construirTablaConceptosTarifario_(items) {
  var filas = items.map(function(it, i) {
    var bg = (i % 2 === 1) ? ' style="background-color:#f8fafc;"' : '';
    return '<tr' + bg + '>' +
      '<td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;">' + escaparHtmlTarifario_(it.conceptoId) + '</td>' +
      '<td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-weight:bold;color:#003B7A;">' + escaparHtmlTarifario_(it.conceptoNombre) + '</td>' +
      '<td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;">' + escaparHtmlTarifario_(it.etiqueta) + '</td>' +
      '<td align="right" style="padding:10px 12px;border-bottom:1px solid #e2e8f0;">' + escaparHtmlTarifario_(it.costo) + '</td>' +
      '<td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;">' + escaparHtmlTarifario_(it.vigenciaDesde) + '</td>' +
      '<td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;">' + escaparHtmlTarifario_(it.vigenciaHasta) + '</td>' +
    '</tr>';
  }).join('');

  var thStyle = 'padding:10px 12px;background-color:#003B7A;border-bottom:2px solid #002855;color:#ffffff;';

  return '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;font-size:13px;border:1px solid #d9e2ec;">' +
    '<thead><tr>' +
      '<th align="left"  style="' + thStyle + '">ID Concepto</th>' +
      '<th align="left"  style="' + thStyle + '">Ruta / Concepto</th>' +
      '<th align="left"  style="' + thStyle + '">Etiqueta (Drivin)</th>' +
      '<th align="right" style="' + thStyle + '">Tarifa</th>' +
      '<th align="left"  style="' + thStyle + '">Vigencia Desde</th>' +
      '<th align="left"  style="' + thStyle + '">Vence</th>' +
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
