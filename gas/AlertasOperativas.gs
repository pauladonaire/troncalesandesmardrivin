// ============================================================
// ARCHIVO GAS: AlertasOperativas.gs  (tipo: Script de Apps Script)
// INSTRUCCIÓN: En el editor de GAS, crear un nuevo archivo de script
//              con el nombre "AlertasOperativas" y pegar este contenido
//
// Dos alertas nuevas, mismo formato visual institucional que
// AlertasVencimientos.gs (reutiliza plantillaEmailTarifario_ y
// escaparHtmlTarifario_ de ese archivo):
//
//   1. ALTA DE VEHÍCULO / TRIPULANTE — avisa apenas Driv.in tiene un
//      vehículo o tripulante nuevo (chequeo por trigger horario, ya que
//      Driv.in no tiene webhooks). Para no repetir el aviso, cada ID ya
//      notificado se guarda en la pestaña Log-Alertas-Operativas.
//
//   2. ETIQUETAS EN TARIFA $0 — todos los días hábiles a las 17hs, manda
//      el listado de etiquetas de Esquemas-Ingresos con "cost" en 0 (por
//      ahora NO revisa Esquemas-Costos, a pedido explícito).
//
// Antes de activar los triggers:
//   a) Correr inicializarLogAltasOperativas_() (es seguro correrla más de
//      una vez, no duplica nada) — carga en el log todos los
//      vehículos/tripulantes que YA existen hoy en Driv.in, para no mandar
//      un alud de "altas" de todo lo que ya existía.
//   b) Correr TEST_enviarMailesDePruebaAltas() y
//      TEST_enviarMailPruebaEtiquetaCero() para ver el diseño real en la
//      bandeja de entrada de Paula — no tocan el log ni mandan nada a los
//      destinatarios reales, se pueden correr las veces que haga falta.
//   c) Recién ahí correr setupTriggerAltasFlotaYTripulantes() y
//      setupTriggerEtiquetasEnCero().
//
// Incidente 29/12/2026: se activó el trigger de altas SIN correr antes
// inicializarLogAltasOperativas_(), y además esa función guardaba el log
// fila por fila (un llamado a Sheets por cada vehículo/tripulante) — con
// cientos de ellos de una sola vez, eso generó ~1000 mails de alta y,
// como algunas filas del log no llegaban a guardarse a tiempo, se
// repitieron en corridas siguientes. Fixes aplicados:
//   - inicializarLogAltasOperativas_() ahora es idempotente (se puede
//     re-correr para recuperarse) y escribe todo en un solo llamado.
//   - El log se graba ANTES de mandar los mails (no después), así un
//     envío fallido no se repite infinito.
//   - Si una corrida detecta más de ALERTAS_ALTA_MAX_POR_CORRIDA altas de
//     golpe, no manda un mail por cada una: avisa una sola vez a Paula y
//     marca todo como notificado.
//   - Los tripulantes se identifican por EMAIL, no por "id" — Driv.in no
//     devuelve id para /users?role_name=driver (columna A de
//     TripulantesTroncales siempre vacía), así que identificar por id
//     hacía que el tripulante NUNCA quedara marcado como notificado.
//   - El mail de alta de vehículo ya no muestra "Patente/Nombre/Tipo"
//     (siempre vacíos en Driv.in) — muestra "Código" (que trae el formato
//     "número - patente"), Empleador y Activo, confirmado en FlotaTroncales.
// ============================================================

// ── Configuración ─────────────────────────────────────────────────────────
var ALERTAS_OPERATIVAS_SHEET_ID = CONFIG.SHEETS.OTROS_DATOS.id;                     // mismo spreadsheet "ExtensionTroncales-Datos"
var ALERTAS_OPERATIVAS_LOG_TAB  = 'Log-Alertas-Operativas';
var ALERTAS_OPERATIVAS_TIMEZONE = 'America/Argentina/Mendoza';
var ALERTAS_OPERATIVAS_EMAIL_PAULA = 'pauladonaire@andesmar.com.ar';

// Alta de vehículo / tripulante
var ALERTAS_ALTA_EMAILS_TO = ['valentinaavena@andesmar.com.ar', 'cargas.ines@andesmar.com.ar'];
var ALERTAS_ALTA_EMAILS_CC = ['roxanachacon@andesmar.com.ar'];

// Etiquetas en tarifa $0 — mismos 6 de Comercial (ALERTAS_TARIFARIO_EMAILS_COMERCIAL
// en AlertasVencimientos.gs), menos emilianoderosas, a pedido explícito.
var ALERTAS_ETIQUETA_CERO_EMAILS = [
  'ivanguirin@andesmar.com.ar',
  'matiasgramajo@andesmar.com.ar',
  'lucianazumer@andesmar.com.ar',
  'luispesci@andesmar.com.ar',
  'flaviorojas@andesmar.com.ar'
];

// Si en una sola corrida aparecen más altas que esto, es señal de que el log
// no está bien sembrado (no son altas reales) — no se manda un mail por cada
// una, se avisa una sola vez a Paula y se marcan como notificadas igual.
var ALERTAS_ALTA_MAX_POR_CORRIDA = 20;

// ════════════════════════════════════════════════════════════════════════
// 1. ALTA DE VEHÍCULO / TRIPULANTE
// ════════════════════════════════════════════════════════════════════════

function obtenerVehiculosDrivin_() {
  var data = drivinGet_('/vehicles');
  return Array.isArray(data) ? data : [];
}

function obtenerTripulantesDrivin_() {
  var data = drivinGet_('/users?role_name=driver');
  return Array.isArray(data) ? data : [];
}

/** Punto de entrada del trigger horario. */
function revisarAltasFlotaYTripulantes() {
  asegurarHojaLogAlertasOperativas_();
  revisarAltasVehiculos_();
  revisarAltasTripulantes_();
}

// NOTA (29-30/12/2026): Driv.in no devuelve "id" para /users?role_name=driver
// (columna A de TripulantesTroncales siempre vacía) — por eso los tripulantes
// se identifican acá por EMAIL, no por id. Para vehículos sí hay "id" real
// (columna A de FlotaTroncales tiene valores), así que esos sí usan id.

function revisarAltasVehiculos_() {
  var lista = obtenerVehiculosDrivin_();
  var yaNotificados = leerIdsYaNotificadosOperativas_('VEHICULO');
  var nuevos = lista.filter(function(v) { return v.id != null && String(v.id) !== '' && !yaNotificados[String(v.id)]; });
  if (!nuevos.length) return;

  if (nuevos.length > ALERTAS_ALTA_MAX_POR_CORRIDA) {
    registrarLogAlertasOperativasBatch_('VEHICULO', nuevos.map(function(v) { return { id: String(v.id), referencia: v.code || '' }; }));
    avisarAltaMasivaOperativas_('VEHICULO', nuevos.length);
    return;
  }

  // Se registra en el log ANTES de mandar los mails: si un envío puntual
  // fallara, preferimos perder esa alerta (queda en el log de ejecución)
  // antes que repetirla en cada corrida siguiente — ver nota del
  // 30/12/2026 en el comentario de cabecera del archivo.
  registrarLogAlertasOperativasBatch_('VEHICULO', nuevos.map(function(v) { return { id: String(v.id), referencia: v.code || '' }; }));

  nuevos.forEach(function(v) {
    try {
      enviarAlertaAltaVehiculo_(v);
    } catch(e) {
      console.error('Error mandando alerta de alta de vehiculo ' + v.id + ': ' + e.message);
    }
  });
}

function revisarAltasTripulantes_() {
  var lista = obtenerTripulantesDrivin_();
  var yaNotificados = leerIdsYaNotificadosOperativas_('TRIPULANTE');
  var nuevos = lista.filter(function(u) { return u.email && !yaNotificados[String(u.email).toLowerCase()]; });
  if (!nuevos.length) return;

  if (nuevos.length > ALERTAS_ALTA_MAX_POR_CORRIDA) {
    registrarLogAlertasOperativasBatch_('TRIPULANTE', nuevos.map(function(u) { return { id: String(u.email).toLowerCase(), referencia: u.email }; }));
    avisarAltaMasivaOperativas_('TRIPULANTE', nuevos.length);
    return;
  }

  registrarLogAlertasOperativasBatch_('TRIPULANTE', nuevos.map(function(u) { return { id: String(u.email).toLowerCase(), referencia: u.email }; }));

  nuevos.forEach(function(u) {
    try {
      enviarAlertaAltaTripulante_(u);
    } catch(e) {
      console.error('Error mandando alerta de alta de tripulante ' + u.email + ': ' + e.message);
    }
  });
}

/**
 * Correr antes de instalar el trigger horario (y es seguro volver a
 * correrla después, por ejemplo para recuperarse de un problema: no
 * duplica filas de lo que ya esté en el log). Marca como "ya notificados"
 * todos los vehículos y tripulantes que existen HOY en Driv.in, para que
 * el trigger no mande un mail por cada uno de ellos — solo avisa de lo
 * realmente nuevo a partir de ahora.
 */
function inicializarLogAltasOperativas_() {
  asegurarHojaLogAlertasOperativas_();

  var vehiculos   = obtenerVehiculosDrivin_();
  var tripulantes = obtenerTripulantesDrivin_();

  var vehiculosNotificados   = leerIdsYaNotificadosOperativas_('VEHICULO');
  var tripulantesNotificados = leerIdsYaNotificadosOperativas_('TRIPULANTE');

  var items = [];
  vehiculos.forEach(function(v) {
    var id = v.id != null ? String(v.id) : '';
    if (id && !vehiculosNotificados[id]) items.push({ tipo: 'VEHICULO', id: id, referencia: v.code || '' });
  });
  tripulantes.forEach(function(u) {
    var id = u.email ? String(u.email).toLowerCase() : '';
    if (id && !tripulantesNotificados[id]) items.push({ tipo: 'TRIPULANTE', id: id, referencia: u.email });
  });

  if (items.length) {
    var ahora = new Date().toISOString();
    sheetsAppend_(ALERTAS_OPERATIVAS_SHEET_ID, ALERTAS_OPERATIVAS_LOG_TAB + '!A:D', items.map(function(it) {
      return [ahora, it.tipo, it.id, it.referencia];
    }));
  }
  console.log('Log de altas actualizado con ' + items.length + ' registro(s) nuevo(s) (de ' +
    vehiculos.length + ' vehículos y ' + tripulantes.length + ' tripulantes relevados). A partir de ahora solo se avisa de lo nuevo.');
}

/** Configura el disparador horario de revisarAltasFlotaYTripulantes. Correr una sola vez (o de nuevo para reinstalar). */
function setupTriggerAltasFlotaYTripulantes() {
  ScriptApp.getProjectTriggers().forEach(function(t) {
    if (t.getHandlerFunction() === 'revisarAltasFlotaYTripulantes') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('revisarAltasFlotaYTripulantes')
    .timeBased()
    .everyHours(1)
    .create();
  console.log('Disparador horario de altas de flota/tripulantes configurado.');
}

function construirAlertaAltaVehiculo_(v) {
  var fechaDisplay = Utilities.formatDate(new Date(), ALERTAS_OPERATIVAS_TIMEZONE, 'dd/MM/yyyy HH:mm');
  var codigo = v.code || '(sin código)';
  var asunto = '[ALTA DE VEHÍCULO] ' + codigo;

  // Driv.in (/vehicles) solo devuelve con datos: id, code (suele venir como
  // "número - patente"), employer_name, is_active — se confirmó mirando
  // FlotaTroncales (29/12/2026): "name"/"plate"/"type" vienen siempre
  // vacíos, así que no se muestran acá para no mostrar filas en blanco.
  var filas = [
    ['Código (Driv.in)', v.code || ''],
    ['Empleador',        v.employer_name || ''],
    ['Activo',           v.is_active != null ? String(v.is_active) : '']
  ];

  var contenido =
    '<p style="margin:0 0 12px 0;">Hola,</p>' +
    '<p style="margin:0 0 16px 0;">Se detectó un vehículo nuevo en Driv.in el <strong>' + fechaDisplay + '</strong>:</p>' +
    construirTablaDatosOperativa_(filas) +
    '<p style="margin:16px 0 0 0;font-size:12px;color:#64748b;">Nota: Driv.in no informa patente, nombre, tipo ni usuario por separado en este endpoint — "Código" suele venir con el formato "número - patente".</p>';

  return { asunto: asunto, cuerpo: plantillaEmailTarifario_('ALTA DE FLOTA', 'Vehículo nuevo detectado', contenido) };
}

function construirAlertaAltaTripulante_(u) {
  var fechaDisplay = Utilities.formatDate(new Date(), ALERTAS_OPERATIVAS_TIMEZONE, 'dd/MM/yyyy HH:mm');
  var nombreCompleto = ((u.first_name || '') + ' ' + (u.last_name || '')).trim();
  var asunto = '[ALTA DE TRIPULANTE] ' + (nombreCompleto || u.email || '(sin nombre)');

  var filas = [
    ['Nombre',          nombreCompleto],
    ['Usuario (email)', u.email || ''],
    ['Teléfono',        u.phone || ''],
    ['DNI',             u.dni   || ''],
    ['Empleador',       u.employer_name || ''],
    ['Activo',          u.is_active != null ? String(u.is_active) : '']
  ];

  var contenido =
    '<p style="margin:0 0 12px 0;">Hola,</p>' +
    '<p style="margin:0 0 16px 0;">Se detectó un tripulante nuevo en Driv.in el <strong>' + fechaDisplay + '</strong>:</p>' +
    construirTablaDatosOperativa_(filas);

  return { asunto: asunto, cuerpo: plantillaEmailTarifario_('ALTA DE TRIPULANTE', nombreCompleto || 'Tripulante nuevo', contenido) };
}

function enviarAlertaAltaVehiculo_(v) {
  var email = construirAlertaAltaVehiculo_(v);
  MailApp.sendEmail({ to: ALERTAS_ALTA_EMAILS_TO.join(','), cc: ALERTAS_ALTA_EMAILS_CC.join(','), subject: email.asunto, htmlBody: email.cuerpo });
}

function enviarAlertaAltaTripulante_(u) {
  var email = construirAlertaAltaTripulante_(u);
  MailApp.sendEmail({ to: ALERTAS_ALTA_EMAILS_TO.join(','), cc: ALERTAS_ALTA_EMAILS_CC.join(','), subject: email.asunto, htmlBody: email.cuerpo });
}

/** Tabla genérica de 2 columnas (campo/valor) para los mails de alta. */
function construirTablaDatosOperativa_(filas) {
  var filasHtml = filas.map(function(f, i) {
    var bg = (i % 2 === 1) ? ' style="background-color:#f8fafc;"' : '';
    return '<tr' + bg + '>' +
      '<td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-weight:bold;color:#003B7A;width:160px;">' + escaparHtmlTarifario_(f[0]) + '</td>' +
      '<td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;">' + escaparHtmlTarifario_(f[1]) + '</td>' +
    '</tr>';
  }).join('');
  return '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;font-size:13px;border:1px solid #d9e2ec;">' +
    '<tbody>' + filasHtml + '</tbody></table>';
}

/**
 * Diagnóstico manual: muestra cuántos vehículos/tripulantes nuevos (sin
 * notificar todavía) hay AHORA MISMO, sin mandar mails ni tocar el log.
 * Correr desde el editor (▶ Ejecutar, con "TEST_revisarAltasFlotaYTripulantes" seleccionada).
 */
function TEST_revisarAltasFlotaYTripulantes() {
  var vehiculos   = obtenerVehiculosDrivin_();
  var tripulantes = obtenerTripulantesDrivin_();
  var vehiculosNotificados   = leerIdsYaNotificadosOperativas_('VEHICULO');
  var tripulantesNotificados = leerIdsYaNotificadosOperativas_('TRIPULANTE');

  var vehiculosNuevos   = vehiculos.filter(function(v)   { return v.id != null && String(v.id) !== '' && !vehiculosNotificados[String(v.id)]; });
  var tripulantesNuevos = tripulantes.filter(function(u) { return u.email && !tripulantesNotificados[String(u.email).toLowerCase()]; });

  console.log('Vehículos nuevos sin notificar: ' + vehiculosNuevos.length);
  vehiculosNuevos.forEach(function(v) { console.log(' - id=' + v.id + ' code=' + (v.code || '')); });
  console.log('Tripulantes nuevos sin notificar: ' + tripulantesNuevos.length);
  tripulantesNuevos.forEach(function(u) { console.log(' - email=' + u.email); });
}

/**
 * Manda a Paula un ejemplo de cada alerta (alta de vehículo + alta de
 * tripulante) con datos de prueba — NO toca el log ni manda nada a los
 * destinatarios reales. Correr desde el editor (▶ Ejecutar, con
 * "TEST_enviarMailesDePruebaAltas" seleccionada).
 */
function TEST_enviarMailesDePruebaAltas() {
  var vehiculoPrueba = {
    id: 'PRUEBA', code: '149 - EDH755 (ejemplo)', employer_name: 'ANDESMAR CARGAS SA (ejemplo)', is_active: true
  };
  var tripulantePrueba = {
    id: 'PRUEBA', first_name: 'Juan', last_name: 'Pérez (ejemplo)',
    email: 'juan.perez.ejemplo@andesmar.com.ar', phone: '261-0000000', dni: '30123456',
    employer_name: 'ANDESMAR CARGAS SA (ejemplo)', is_active: true
  };

  var alertaVehiculo   = construirAlertaAltaVehiculo_(vehiculoPrueba);
  var alertaTripulante = construirAlertaAltaTripulante_(tripulantePrueba);

  MailApp.sendEmail({ to: ALERTAS_OPERATIVAS_EMAIL_PAULA, subject: '[PRUEBA] ' + alertaVehiculo.asunto,   htmlBody: alertaVehiculo.cuerpo });
  MailApp.sendEmail({ to: ALERTAS_OPERATIVAS_EMAIL_PAULA, subject: '[PRUEBA] ' + alertaTripulante.asunto, htmlBody: alertaTripulante.cuerpo });

  console.log('2 mails de prueba (alta vehículo + alta tripulante) enviados a ' + ALERTAS_OPERATIVAS_EMAIL_PAULA + '. No se tocó el log ni se mandó nada a los destinatarios reales.');
}

// ── Log de IDs ya notificados (deduplicación) ───────────────────────────────

/** Crea la pestaña Log-Alertas-Operativas (con encabezados) si todavía no existe. */
function asegurarHojaLogAlertasOperativas_() {
  var token   = getServiceAccountToken_(['https://www.googleapis.com/auth/spreadsheets']);
  var urlMeta = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(ALERTAS_OPERATIVAS_SHEET_ID) + '?fields=sheets.properties(title)';
  var respMeta = UrlFetchApp.fetch(urlMeta, { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
  var meta = JSON.parse(respMeta.getContentText());
  if (meta.error) throw new Error('asegurarHojaLogAlertasOperativas_: ' + JSON.stringify(meta.error));

  var existe = (meta.sheets || []).some(function(s) { return s.properties.title === ALERTAS_OPERATIVAS_LOG_TAB; });
  if (existe) return;

  var urlBatch = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(ALERTAS_OPERATIVAS_SHEET_ID) + ':batchUpdate';
  var respBatch = UrlFetchApp.fetch(urlBatch, {
    method:      'post',
    contentType: 'application/json',
    headers:     { Authorization: 'Bearer ' + token },
    payload:     JSON.stringify({ requests: [{ addSheet: { properties: { title: ALERTAS_OPERATIVAS_LOG_TAB } } }] }),
    muteHttpExceptions: true
  });
  var dataBatch = JSON.parse(respBatch.getContentText());
  if (dataBatch.error) throw new Error('asegurarHojaLogAlertasOperativas_ (addSheet): ' + JSON.stringify(dataBatch.error));

  sheetsWrite_(ALERTAS_OPERATIVAS_SHEET_ID, ALERTAS_OPERATIVAS_LOG_TAB + '!A1:D1', [[
    'Fecha_Deteccion', 'Tipo', 'ID_Drivin', 'Referencia'
  ]]);
}

/** Diccionario { id: true } de todos los IDs de un tipo (VEHICULO/TRIPULANTE) ya notificados. */
function leerIdsYaNotificadosOperativas_(tipo) {
  var rows = sheetsRead_(ALERTAS_OPERATIVAS_SHEET_ID, ALERTAS_OPERATIVAS_LOG_TAB + '!A:D');
  var set = {};
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][1]) === tipo) set[String(rows[i][2])] = true;
  }
  return set;
}

/** Registra varios IDs de una sola vez (1 sola llamada a Sheets por corrida, en vez de una por ID). */
function registrarLogAlertasOperativasBatch_(tipo, items) {
  if (!items.length) return;
  var ahora = new Date().toISOString();
  var filas = items.map(function(it) { return [ahora, tipo, it.id, it.referencia]; });
  sheetsAppend_(ALERTAS_OPERATIVAS_SHEET_ID, ALERTAS_OPERATIVAS_LOG_TAB + '!A:D', filas);
}

/**
 * Avisa a Paula (no a los destinatarios reales) cuando una corrida detecta
 * más altas de golpe que ALERTAS_ALTA_MAX_POR_CORRIDA — normalmente señal
 * de que el log no está bien sembrado, no de altas reales. Pasó el
 * 29/12/2026: sin inicializarLogAltasOperativas_() corrida antes de activar
 * el trigger, se mandó un mail por cada vehículo/tripulante ya existente.
 */
function avisarAltaMasivaOperativas_(tipo, cantidad) {
  var asunto = '[REVISAR] Se detectaron ' + cantidad + ' altas de ' + tipo + ' de una sola vez';
  var contenido =
    '<p style="margin:0 0 12px 0;">Hola,</p>' +
    '<p style="margin:0 0 16px 0;">En esta corrida se detectaron <strong>' + cantidad + '</strong> altas de "' + escaparHtmlTarifario_(tipo) + '" al mismo tiempo — ' +
    'es demasiado para ser altas reales nuevas, así que no se mandó un mail por cada una (para no inundar a Comercial/Operaciones). ' +
    'Seguramente el log de altas ya notificadas estaba vacío o incompleto — conviene revisar la pestaña <code>' + ALERTAS_OPERATIVAS_LOG_TAB + '</code>. ' +
    'Estos IDs ya quedaron marcados como notificados para que no se repitan en la próxima corrida.</p>';
  MailApp.sendEmail({
    to: ALERTAS_OPERATIVAS_EMAIL_PAULA,
    subject: asunto,
    htmlBody: plantillaEmailTarifario_('AVISO INTERNO', 'Alta masiva detectada', contenido)
  });
}

// ════════════════════════════════════════════════════════════════════════
// 2. ETIQUETAS EN TARIFA $0 (Esquemas-Ingresos)
// ════════════════════════════════════════════════════════════════════════

/** Punto de entrada del trigger diario (17hs). Se salta sábados y domingos. */
function revisarEtiquetasEnCero() {
  var diaSemana = Number(Utilities.formatDate(new Date(), ALERTAS_OPERATIVAS_TIMEZONE, 'u')); // 1=lunes … 7=domingo
  if (diaSemana === 6 || diaSemana === 7) {
    console.log('Hoy es fin de semana — no se revisan etiquetas en $0.');
    return;
  }

  var items = relevarEtiquetasEnCero_();
  if (!items.length) {
    console.log('No hay etiquetas en tarifa $0 hoy.');
    return;
  }
  enviarAlertaEtiquetaCero_(items);
}

/** Configura el disparador diario (17:00, hora Argentina) de revisarEtiquetasEnCero. */
function setupTriggerEtiquetasEnCero() {
  ScriptApp.getProjectTriggers().forEach(function(t) {
    if (t.getHandlerFunction() === 'revisarEtiquetasEnCero') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('revisarEtiquetasEnCero')
    .timeBased()
    .atHour(17)
    .everyDays(1)
    .create();
  console.log('Disparador diario de etiquetas en $0 configurado (17:00, salta fines de semana por código).');
}

/**
 * Lee Esquemas-Ingresos y devuelve los conceptos con "cost" = 0, excluyendo
 * los mismos casos que ya excluye la alerta de vencimientos (DESACTIVADO en
 * output_tag3, SINTARIFA/NOUSAR en el nombre o la etiqueta) — esos $0 son
 * intencionales, no un olvido.
 */
function relevarEtiquetasEnCero_() {
  var rows = sheetsRead_(ALERTAS_TARIFARIO_SHEET_ID, ALERTAS_TARIFARIO_TAB + '!A:AA');
  if (rows.length < 2) return [];

  var headers = rows[0];
  function idx(nombreCol) { return headers.indexOf(nombreCol); }
  var iSchemaId   = idx('schema_id');
  var iSchemaName = idx('schema_name');
  var iConceptoId = idx('cost_concept_id');
  var iConceptoNm = idx('cost_concept_name');
  var iCost       = idx('cost');
  var iTagHasta   = idx('output_tag2');
  var iTag3       = idx('output_tag3');
  var iEtiqueta   = idx('cost_allocation_tags');

  var items = [];
  for (var i = 1; i < rows.length; i++) {
    var row = rows[i];

    var tag3 = String(row[iTag3] || '').trim().toUpperCase();
    if (tag3.indexOf('DESACTIVADO') !== -1) continue;

    var conceptoNombre = String(row[iConceptoNm] || '');
    var etiqueta = String(row[iEtiqueta] || '');
    if (/SINTARIFA|NOUSAR/i.test(conceptoNombre) || /SINTARIFA|NOUSAR/i.test(etiqueta)) continue;

    var costoRaw = row[iCost];
    if (costoRaw === '' || costoRaw == null) continue; // sin dato cargado — no es "en $0"
    var costo = Number(costoRaw);
    if (isNaN(costo) || costo !== 0) continue;

    items.push({
      schemaId:       String(row[iSchemaId]   || ''),
      schemaName:     String(row[iSchemaName] || ''),
      conceptoId:     String(row[iConceptoId] || ''),
      conceptoNombre: conceptoNombre,
      etiqueta:       etiqueta,
      vigenciaHasta:  String(row[iTagHasta] || '')
    });
  }
  return items;
}

function enviarAlertaEtiquetaCero_(items) {
  var email = construirAlertaEtiquetaCero_(items);
  MailApp.sendEmail({ to: ALERTAS_ETIQUETA_CERO_EMAILS.join(','), subject: email.asunto, htmlBody: email.cuerpo });
}

/** Arma asunto+cuerpo de la alerta de etiquetas en $0 SIN enviar nada — separado para poder probarlo. */
function construirAlertaEtiquetaCero_(items) {
  var hoyDisplay = Utilities.formatDate(new Date(), ALERTAS_OPERATIVAS_TIMEZONE, 'dd/MM/yyyy');
  var asunto = '[ETIQUETAS EN $0] ' + items.length + ' etiqueta(s) con tarifa en cero - ' + hoyDisplay;

  var kpiBox =
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 16px 0;">' +
      '<tr><td style="background-color:#fff7ed;border:1px solid #fed7aa;border-radius:6px;padding:14px;text-align:center;">' +
        '<span style="display:block;font-size:22px;font-weight:bold;color:#c2410c;">' + items.length + '</span>' +
        '<span style="display:block;font-size:11px;font-weight:bold;color:#9a3412;text-transform:uppercase;margin-top:2px;letter-spacing:0.5px;">etiqueta(s) con tarifa en $0 hoy</span>' +
      '</td></tr>' +
    '</table>';

  var filasHtml = items.map(function(it, i) {
    var bg = (i % 2 === 1) ? ' style="background-color:#f8fafc;"' : '';
    return '<tr' + bg + '>' +
      '<td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;">' + escaparHtmlTarifario_(it.schemaName) + '</td>' +
      '<td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;">' + escaparHtmlTarifario_(it.conceptoId) + '</td>' +
      '<td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-weight:bold;color:#003B7A;">' + escaparHtmlTarifario_(it.conceptoNombre) + '</td>' +
      '<td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;">' + escaparHtmlTarifario_(it.etiqueta) + '</td>' +
      '<td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;">' + escaparHtmlTarifario_(it.vigenciaHasta) + '</td>' +
    '</tr>';
  }).join('');

  var thStyle = 'padding:10px 12px;background-color:#003B7A;border-bottom:2px solid #002855;color:#ffffff;';
  var tabla =
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;font-size:13px;border:1px solid #d9e2ec;">' +
      '<thead><tr>' +
        '<th align="left" style="' + thStyle + '">Cliente</th>' +
        '<th align="left" style="' + thStyle + '">ID Concepto</th>' +
        '<th align="left" style="' + thStyle + '">Ruta / Concepto</th>' +
        '<th align="left" style="' + thStyle + '">Etiqueta (Drivin)</th>' +
        '<th align="left" style="' + thStyle + '">Vigencia Hasta</th>' +
      '</tr></thead><tbody>' + filasHtml + '</tbody></table>';

  var contenido =
    '<p style="margin:0 0 12px 0;">Hola,</p>' +
    '<p style="margin:0 0 16px 0;">Listado de etiquetas de <strong>Esquemas-Ingresos</strong> con tarifa cargada en <strong>$0</strong> al día de hoy:</p>' +
    kpiBox + tabla;

  return { asunto: asunto, cuerpo: plantillaEmailTarifario_('REVISIÓN DIARIA · 17HS', 'Etiquetas en tarifa $0', contenido) };
}

/**
 * Diagnóstico manual: relevanta igual que revisarEtiquetasEnCero pero NO
 * manda mails — solo muestra en el log de ejecución qué encontró. Correr
 * desde el editor (▶ Ejecutar, con "TEST_revisarEtiquetasEnCero" seleccionada).
 */
function TEST_revisarEtiquetasEnCero() {
  var items = relevarEtiquetasEnCero_();
  console.log(items.length + ' etiqueta(s) en tarifa $0 encontradas hoy.');
  items.forEach(function(it) {
    console.log(' - ' + it.schemaName + ' / ' + it.conceptoNombre + ' (etiqueta: ' + it.etiqueta + ', vence ' + it.vigenciaHasta + ')');
  });
  return items;
}

/**
 * Manda a Paula un ejemplo de la alerta de etiquetas en $0 con datos de
 * prueba — NO manda nada a los destinatarios reales. Correr desde el
 * editor (▶ Ejecutar, con "TEST_enviarMailPruebaEtiquetaCero" seleccionada).
 */
function TEST_enviarMailPruebaEtiquetaCero() {
  var itemsPrueba = [
    { schemaId: 'PRUEBA', schemaName: 'CLIENTE DE PRUEBA (no es real)', conceptoId: '999', conceptoNombre: 'MENDOZA - BUENOS AIRES (ejemplo)', etiqueta: 'ETIQUETA-EJEMPLO',   vigenciaHasta: '2026-12-31' },
    { schemaId: 'PRUEBA', schemaName: 'CLIENTE DE PRUEBA (no es real)', conceptoId: '998', conceptoNombre: 'SAN LUIS - MENDOZA (ejemplo)',     etiqueta: 'ETIQUETA-EJEMPLO-2', vigenciaHasta: '2026-11-30' }
  ];
  var email = construirAlertaEtiquetaCero_(itemsPrueba);
  MailApp.sendEmail({ to: ALERTAS_OPERATIVAS_EMAIL_PAULA, subject: '[PRUEBA] ' + email.asunto, htmlBody: email.cuerpo });
  console.log('Mail de prueba de etiquetas en $0 enviado a ' + ALERTAS_OPERATIVAS_EMAIL_PAULA + '.');
}
