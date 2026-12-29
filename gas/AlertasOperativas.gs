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
//   a) Correr UNA VEZ inicializarLogAltasOperativas_() — carga en el log
//      todos los vehículos/tripulantes que YA existen hoy en Driv.in,
//      para no mandar un alud de "altas" de todo lo que ya existía.
//   b) Correr TEST_enviarMailesDePruebaAltas() y
//      TEST_enviarMailPruebaEtiquetaCero() para ver el diseño real en la
//      bandeja de entrada de Paula — no tocan el log ni mandan nada a los
//      destinatarios reales, se pueden correr las veces que haga falta.
//   c) Recién ahí correr setupTriggerAltasFlotaYTripulantes() y
//      setupTriggerEtiquetasEnCero().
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

// ════════════════════════════════════════════════════════════════════════
// 1. ALTA DE VEHÍCULO / TRIPULANTE
// ════════════════════════════════════════════════════════════════════════

/** Punto de entrada del trigger horario. */
function revisarAltasFlotaYTripulantes() {
  asegurarHojaLogAlertasOperativas_();
  revisarAltasVehiculos_();
  revisarAltasTripulantes_();
}

function revisarAltasVehiculos_() {
  var lista = Array.isArray(drivinGet_('/vehicles')) ? drivinGet_('/vehicles') : [];
  var yaNotificados = leerIdsYaNotificadosOperativas_('VEHICULO');

  lista.forEach(function(v) {
    var id = String(v.id || '');
    if (!id || yaNotificados[id]) return;
    try {
      enviarAlertaAltaVehiculo_(v);
      registrarLogAlertaOperativa_('VEHICULO', id, v.plate || v.code || v.name || '');
    } catch(e) {
      console.error('Error mandando alerta de alta de vehiculo ' + id + ': ' + e.message);
    }
  });
}

function revisarAltasTripulantes_() {
  var lista = Array.isArray(drivinGet_('/users?role_name=driver')) ? drivinGet_('/users?role_name=driver') : [];
  var yaNotificados = leerIdsYaNotificadosOperativas_('TRIPULANTE');

  lista.forEach(function(u) {
    var id = String(u.id || '');
    if (!id || yaNotificados[id]) return;
    try {
      enviarAlertaAltaTripulante_(u);
      registrarLogAlertaOperativa_('TRIPULANTE', id, u.email || ((u.first_name || '') + ' ' + (u.last_name || '')).trim());
    } catch(e) {
      console.error('Error mandando alerta de alta de tripulante ' + id + ': ' + e.message);
    }
  });
}

/**
 * Correr UNA SOLA VEZ, antes de instalar el trigger horario: marca como
 * "ya notificados" todos los vehículos y tripulantes que YA existen hoy en
 * Driv.in, para que la primera corrida del trigger no mande un mail por
 * cada uno de ellos (solo a partir de acá se avisa lo realmente nuevo).
 */
function inicializarLogAltasOperativas_() {
  asegurarHojaLogAlertasOperativas_();

  var vehiculos   = Array.isArray(drivinGet_('/vehicles')) ? drivinGet_('/vehicles') : [];
  var tripulantes = Array.isArray(drivinGet_('/users?role_name=driver')) ? drivinGet_('/users?role_name=driver') : [];

  var filas = [];
  vehiculos.forEach(function(v) {
    if (v.id != null) filas.push([new Date().toISOString(), 'VEHICULO', String(v.id), v.plate || v.code || '']);
  });
  tripulantes.forEach(function(u) {
    if (u.id != null) filas.push([new Date().toISOString(), 'TRIPULANTE', String(u.id), u.email || '']);
  });

  if (filas.length) sheetsAppend_(ALERTAS_OPERATIVAS_SHEET_ID, ALERTAS_OPERATIVAS_LOG_TAB + '!A:D', filas);
  console.log('Log de altas inicializado con ' + filas.length + ' registro(s) existentes (' +
    vehiculos.length + ' vehículos, ' + tripulantes.length + ' tripulantes). A partir de ahora solo se avisa de lo nuevo.');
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
  var patente = v.plate || '(sin patente)';
  var asunto = '[ALTA DE VEHÍCULO] ' + patente;

  var filas = [
    ['Patente',   v.plate || ''],
    ['Código',    v.code  || ''],
    ['Nombre',    v.name  || ''],
    ['Tipo',      v.type  || ''],
    ['Empleador', v.employer_name || ''],
    ['Activo',    v.is_active != null ? String(v.is_active) : '']
  ];

  var contenido =
    '<p style="margin:0 0 12px 0;">Hola,</p>' +
    '<p style="margin:0 0 16px 0;">Se detectó un vehículo nuevo en Driv.in el <strong>' + fechaDisplay + '</strong>:</p>' +
    construirTablaDatosOperativa_(filas) +
    '<p style="margin:16px 0 0 0;font-size:12px;color:#64748b;">Nota: Driv.in no informa un "usuario" asociado al vehículo en este endpoint, así que ese dato no se puede incluir acá.</p>';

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
  var vehiculos   = Array.isArray(drivinGet_('/vehicles')) ? drivinGet_('/vehicles') : [];
  var tripulantes = Array.isArray(drivinGet_('/users?role_name=driver')) ? drivinGet_('/users?role_name=driver') : [];
  var vehiculosNotificados   = leerIdsYaNotificadosOperativas_('VEHICULO');
  var tripulantesNotificados = leerIdsYaNotificadosOperativas_('TRIPULANTE');

  var vehiculosNuevos   = vehiculos.filter(function(v)   { return v.id != null && !vehiculosNotificados[String(v.id)]; });
  var tripulantesNuevos = tripulantes.filter(function(u) { return u.id != null && !tripulantesNotificados[String(u.id)]; });

  console.log('Vehículos nuevos sin notificar: ' + vehiculosNuevos.length);
  vehiculosNuevos.forEach(function(v) { console.log(' - id=' + v.id + ' patente=' + (v.plate || '')); });
  console.log('Tripulantes nuevos sin notificar: ' + tripulantesNuevos.length);
  tripulantesNuevos.forEach(function(u) { console.log(' - id=' + u.id + ' email=' + (u.email || '')); });
}

/**
 * Manda a Paula un ejemplo de cada alerta (alta de vehículo + alta de
 * tripulante) con datos de prueba — NO toca el log ni manda nada a los
 * destinatarios reales. Correr desde el editor (▶ Ejecutar, con
 * "TEST_enviarMailesDePruebaAltas" seleccionada).
 */
function TEST_enviarMailesDePruebaAltas() {
  var vehiculoPrueba = {
    id: 'PRUEBA', plate: 'AA123BB', code: 'V-001', name: 'Scania R450 (ejemplo)',
    type: 'Camión', employer_name: 'ANDESMAR CARGAS SA (ejemplo)', is_active: true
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

function registrarLogAlertaOperativa_(tipo, id, referencia) {
  sheetsAppend_(ALERTAS_OPERATIVAS_SHEET_ID, ALERTAS_OPERATIVAS_LOG_TAB + '!A:D', [[
    new Date().toISOString(), tipo, id, referencia
  ]]);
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
