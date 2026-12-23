// ============================================================
// ARCHIVO GAS: Excel.gs  (tipo: Script de Apps Script)
// INSTRUCCIÓN: En el editor de GAS, crear un nuevo archivo de script
//              con el nombre "Excel" y pegar este contenido
// ============================================================

/**
 * Crea una planilla Google Sheets nativa en Drive y registra viajes en historial.
 * Reemplaza la generación de Excel desde el frontend (Mejora 17).
 */
function crearPlanillaViajes(token, viajes, planDatos) {
  const session = validateSession(token);
  if (!session) throw new Error('Sesión inválida o expirada');
  try {
    var nombre = ('Troncales_' + planDatos.nombre + '_' + planDatos.fecha)
      .replace(/[\/\\?%*:|"<>]/g, '_');

    var ss      = SpreadsheetApp.create(nombre);
    var ssId    = ss.getId();
    var fileUrl = 'https://docs.google.com/spreadsheets/d/' + ssId + '/edit';

    // Operaciones DriveApp — no críticas (pueden fallar si faltan permisos de Drive)
    try {
      var archivo = DriveApp.getFileById(ssId);
      try {
        var folder = DriveApp.getFolderById(CONFIG.DRIVE.FOLDER_ID);
        folder.addFile(archivo);
        try { DriveApp.getRootFolder().removeFile(archivo); } catch(eRem) {}
      } catch(eFold) {
        console.warn('No se pudo mover a carpeta destino: ' + eFold.message);
      }
      archivo.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
      fileUrl = archivo.getUrl();
    } catch(eDrive) {
      console.warn('DriveApp no disponible, usando URL directa: ' + eDrive.message);
    }

    var hoja    = ss.getActiveSheet();
    hoja.setName('Viajes');
    var headers = getHeadersExcel_();
    hoja.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    if (viajes && viajes.length) {
      var rows = viajes.map(function(v) {
        return construirFilaViaje_(v, planDatos, session.email);
      });
      hoja.getRange(2, 1, rows.length, headers.length).setValues(rows);
    }
    hoja.autoResizeColumns(1, headers.length);

    // Registro en historial — no crítico para la respuesta al frontend (el
    // plan ya se creó arriba), pero si falla acá los viajes NUNCA llegan a
    // mandarse a Aker (registrarViajesEnSheet_ es quien programa ese envío) y
    // antes quedaba sin ningún rastro — ni en LogsAker ni en "Errores Aker" —
    // porque el intento de envío nunca llegaba a existir. Se vio con el plan
    // EXPRESS 21-12 (Tobías, 22/12/2026): 12 viajes cargados bien en Troncales
    // pero nunca llegaron a Aker. Ahora, si falla, igual queda un registro en
    // LogsAker para que aparezca en "Errores Aker" y se pueda reintentar.
    try {
      registrarViajesEnSheet_(viajes || [], planDatos, session.email);
    } catch(eReg) {
      console.warn('registrarViajesEnSheet_ error: ' + eReg.message);
      logIntentoAker_({
        ok:    false,
        error: 'No se pudo registrar/programar el envío a Aker del plan "' + (planDatos.nombre || '') + '": ' + eReg.message,
        codigoExterno: planDatos.nombre || ''
      });
    }

    return { ok: true, fileUrl: fileUrl, fileId: ssId };
  } catch(e) {
    console.error('crearPlanillaViajes error: ' + e.message + '\n' + e.stack);
    return { ok: false, error: e.message };
  }
}

function getHeadersExcel_() {
  return [
    'Fecha Maxima de Entrega','Nombre Plan','Esquema','Código de despacho',
    'Unidades_1','Unidades_2','Unidades_3','Prioridad','Código de dirección',
    'Nombre dirección','Nombre cliente','Tipo','Dirección 1','Referencias',
    'Descripción','Comuna','Provincia','Región','País','Código Postal',
    'Latitud','Longitud','Tiempo de servicio','Inicio Ventana 1','Fin Ventana 1',
    'Características','Asignación vehículo','Telefono de Contacto','Email de Contacto',
    'Unidades del artículo','Código del artículo','Descripción del artículo',
    'Exclusividad','Posicion','Proveedor','Inicio ventana 2','Fin ventana 2',
    'Código cliente','Nombre de contacto','Código Alternativo',
    'Mail aprobar ruta','Mail iniciar ruta','Mail en camino a direccion',
    'Mail entrega finalizada','Código de ruta','Número de viaje','Tipo Unidad',
    'Texto 1','Texto 2','Texto 3','Texto 4','Texto 5','Texto 6','Texto 7',
    'Texto 8','Texto 9','Texto 10','Texto 11','Número 1','Número 2','Número 3',
    'Número 4','Correo Conductor','Costo Asignación','Columna dummy',
    'Fecha Facturación','Ruta Maestra','Descripción Despacho',
    'Tel contacto ruta aprobada','Tel contacto ruta iniciada',
    'Tel contacto cerca del lugar','Tel contacto entrega',
    'Código zona de ventas','Unidades requeridas por item','Tag de Busqueda',
    'Fecha de proceso','Folio','Orden de compra','Nombre 2do Contacto',
    'Teléfono 2do Contacto','Email 2do Contacto','Categoría','url','token',
    'url con token','Unidades_4','Tipo de orden','Paquete de datos',
    'Código proveedor','Texto 12','Texto 13','Texto 14','Texto 15','Texto 16',
    'Texto 17','Texto 18','Texto 19','Texto 20','Código Empleador',
    'Prioridad de Secuencia'
  ];
}

/**
 * Sube el Excel a Drive y registra los viajes en el Sheet de histórico.
 * @param {string} token
 * @param {string} base64 - Contenido del .xlsx en base64
 * @param {string} nombreArchivo - Nombre del archivo a crear en Drive
 * @param {Array}  viajes - Array de objetos con datos de cada viaje
 * @param {object} planDatos - { nombre, fechaViaje, schemaCode, fechaMaxEntrega }
 * @returns {{ ok: boolean, fileUrl?: string, fileId?: string, error?: string }}
 */
function subirExcelADrive(token, base64, nombreArchivo, viajes, planDatos) {
  const session = validateSession(token);
  if (!session) throw new Error('Sesión inválida o expirada');

  try {
    const archivo = driveUploadFile_(
      nombreArchivo,
      base64,
      CONFIG.DRIVE.FOLDER_ID
    );

    registrarViajesEnSheet_(viajes, planDatos, session.email);

    return {
      ok:      true,
      fileUrl: archivo.webViewLink,
      fileId:  archivo.id
    };
  } catch(e) {
    console.error('subirExcelADrive error: ' + e.message);
    return { ok: false, error: e.message };
  }
}

/**
 * Registra viajes en el Sheet ViajesTotalesTroncales.
 * Columnas 1-100: datos del Excel. Columnas 101-104: metadatos.
 * La columna 104 (CZ) requiere agregar el header "Fecha Inicio Viaje" a mano
 * en la fila 1 del Sheet — no se toca ninguna columna existente (Mejora Aker).
 */
function registrarViajesEnSheet_(viajes, planDatos, emailUsuario) {
  const cfg  = CONFIG.SHEETS.VIAJES;
  const now  = new Date().toISOString();

  const rows = viajes.map(function(v) {
    // 100 columnas en el mismo orden del Excel
    var fila = construirFilaViaje_(v, planDatos, emailUsuario);
    // Columnas 101-104
    fila.push(emailUsuario);
    fila.push(planDatos.nombre);
    fila.push(now);
    fila.push(planDatos.fecha || ''); // [103] col CZ — fecha de inicio del viaje cargada al crear el plan
    return fila;
  });

  if (rows.length > 0) {
    sheetsAppend_(cfg.id, cfg.tab, rows);
    // Dispara el envío automático a Aker de las filas recién agregadas.
    // Corre en un trigger aparte (no acá adentro) para no atrasar esta
    // respuesta — la fila 8788 es donde arranca este envío automático, un
    // Excel con muchos viajes tardaría demasiado si se mandara a Aker uno
    // por uno antes de contestarle al frontend.
    programarEnvioAkerEnSegundoPlano_();
  }
}

/**
 * Construye el array de 100 valores para un viaje.
 * Este mismo orden se usa en el Excel generado en el frontend (viajes.js.html).
 */
function construirFilaViaje_(v, planDatos, emailUsuario) {
  var etiquetas = [].concat(
    Array.isArray(v.etiquetasCosto)    ? v.etiquetasCosto    : [],
    Array.isArray(v.etiquetasIngreso)  ? v.etiquetasIngreso  : []
  ).join(',');

  // paradasMeli (MELI, horario real por parada) serializado: cada campo
  // "Texto N" de la plantilla admite 255 caracteres máximos (límite de la
  // carga a Driv.in) — con 4-5 paradas el JSON solo no entra en una celda.
  // Se reparte en tramos de 255 caracteres entre Texto 16 y Texto 20 (antes
  // siempre vacías), que Aker.gs reconstruye concatenándolas antes de
  // parsear — ver construirPayloadItinerarioAker_.
  var paradasMeliJson   = (Array.isArray(v.paradasMeli) && v.paradasMeli.length) ? JSON.stringify(v.paradasMeli) : '';
  var paradasMeliPartes = _trocearTexto255_(paradasMeliJson, 5);

  return [
    planDatos.fechaMaxEntrega          || '', // [0]  Fecha Maxima de Entrega
    planDatos.nombre                   || '', // [1]  Nombre Plan
    planDatos.schemaCode               || '', // [2]  Esquema
    v.codigoDespacho                   || '', // [3]  Código de despacho
    v.unidades1                        || '', // [4]  Unidades_1
    v.unidades2                        || '', // [5]  Unidades_2
    v.unidades3                        || '', // [6]  Unidades_3
    '',                                       // [7]  Prioridad
    v.codigoDireccion                  || '', // [8]  Código de dirección
    '',                                       // [9]  Nombre dirección
    '',                                       // [10] Nombre cliente
    '',                                       // [11] Tipo
    '',                                       // [12] Dirección 1
    '',                                       // [13] Referencias
    '',                                       // [14] Descripción
    '',                                       // [15] Comuna
    '',                                       // [16] Provincia
    '',                                       // [17] Región
    '',                                       // [18] País
    '',                                       // [19] Código Postal
    '',                                       // [20] Latitud
    '',                                       // [21] Longitud
    '',                                       // [22] Tiempo de servicio
    '',                                       // [23] Inicio Ventana 1
    '',                                       // [24] Fin Ventana 1
    '',                                       // [25] Características
    v.vehiculo                         || '', // [26] Asignación vehículo
    '',                                       // [27] Telefono de Contacto
    '',                                       // [28] Email de Contacto
    '',                                       // [29] Unidades del artículo
    '',                                       // [30] Código del artículo
    '',                                       // [31] Descripción del artículo
    '',                                       // [32] Exclusividad
    v.posicion != null ? v.posicion : '',     // [33] Posicion — orden de la parada (Viajes con Paradas; vacío en los demás módulos)
    v.proveedor                        || '', // [34] Proveedor
    '',                                       // [35] Inicio ventana 2
    '',                                       // [36] Fin ventana 2
    '',                                       // [37] Código cliente
    '',                                       // [38] Nombre de contacto
    v.codigoAlternativo                || '', // [39] Código Alternativo
    '',                                       // [40] Mail aprobar ruta
    '',                                       // [41] Mail iniciar ruta
    '',                                       // [42] Mail en camino a direccion
    '',                                       // [43] Mail entrega finalizada
    v.codigoRuta || v.codigoDespacho   || '', // [44] Código de ruta — normalmente = col [3]; en Viajes con Paradas es el código compartido por todas las paradas de un mismo vehículo (agrupador para Aker)
    v.numeroViaje != null ? v.numeroViaje : '', // [45] Número de viaje — en Viajes con Paradas siempre 1 (identifica que todas las paradas son UN mismo viaje)
    '',                                       // [46] Tipo Unidad
    '',                                       // [47] Texto 1
    '',                                       // [48] Texto 2
    '',                                       // [49] Texto 3
    '',                                       // [50] Texto 4
    v.rutaKmOrigenDestino              || '', // [51] Texto 5 → KM,Origen,Destino de la Ruta Maestra
    etiquetas,                                // [52] Texto 6
    v.arrastre                         || '', // [53] Texto 7
    [v.codigoDespacho, v.empleador, v.proveedor].filter(Boolean).join('-'), // [54] Texto 8
    v.descripcionViaje                 || '', // [55] Texto 9
    v.segundoConductorNombre           || '', // [56] Texto 10
    v.rutaMaestra                      || '', // [57] Texto 11
    '',                                       // [58] Número 1
    '',                                       // [59] Número 2
    '',                                       // [60] Número 3
    '',                                       // [61] Número 4
    v.conductorEmail                   || '', // [62] Correo Conductor
    etiquetas,                                // [63] Costo Asignación
    '',                                       // [64] Columna dummy
    '',                                       // [65] Fecha Facturación
    v.omitirRutaMaestraColumna ? '' : (v.rutaMaestra || ''), // [66] Ruta Maestra — en Viajes con Paradas se deja vacía a propósito (la Ruta Maestra elegida ahí es solo informativa, va en Texto 11 [57], no acá — evita que el envío automático a Aker la trate como una ruta maestra real a expandir)
    '',                                       // [67] Descripción Despacho
    '',                                       // [68] Telefono contacto ruta aprobada
    '',                                       // [69] Telefono contacto ruta iniciada
    '',                                       // [70] Telefono contacto cerca del lugar
    '',                                       // [71] Telefono contacto entrega
    '',                                       // [72] Código zona de ventas
    '',                                       // [73] Unidades requeridas por item
    '',                                       // [74] Tag de Busqueda
    '',                                       // [75] Fecha de proceso
    '',                                       // [76] Folio
    '',                                       // [77] Orden de compra
    '',                                       // [78] Nombre 2do Contacto
    '',                                       // [79] Teléfono 2do Contacto
    emailUsuario,                             // [80] Email 2do Contacto
    '',                                       // [81] Categoría
    '',                                       // [82] url
    '',                                       // [83] token
    '',                                       // [84] url con token
    '',                                       // [85] Unidades_4
    '',                                       // [86] Tipo de orden
    '',                                       // [87] Paquete de datos
    '',                                       // [88] Código proveedor
    emailUsuario,                             // [89] Texto 12
    v.empleador                      || '', // [90] Texto 13  → Empleador
    v.conductorNombre                || '', // [91] Texto 14  → Nombre Conductor 1
    planDatos.mesa                     || '', // [92] Texto 15  → Mesa Aker (NACIONAL/MELI/EXPRESS/CHILE), elegida al crear el plan
    paradasMeliPartes[0], // [93] Texto 16 → paradas con horario real por parada (MELI, viajes.js.html Excel Origen N/ETA N), tramo 1/5 — ver Aker.gs construirPayloadItinerarioAker_
    paradasMeliPartes[1], // [94] Texto 17 → paradasMeli, tramo 2/5
    paradasMeliPartes[2], // [95] Texto 18 → paradasMeli, tramo 3/5
    paradasMeliPartes[3], // [96] Texto 19 → paradasMeli, tramo 4/5
    paradasMeliPartes[4], // [97] Texto 20 → paradasMeli, tramo 5/5
    '',                                       // [98] Código Empleador
    v.prioridadSecuencia != null ? v.prioridadSecuencia : '' // [99] Prioridad de Secuencia — en Viajes con Paradas: 1,2,3... según el orden de cada parada
  ];
}

/**
 * Parte un texto en tramos de 255 caracteres (límite de los campos "Texto N"
 * de la plantilla, por la carga a Driv.in). Devuelve siempre `n` elementos
 * (rellena con '' los que no hagan falta) para poder asignarlos directo a
 * posiciones fijas del array de construirFilaViaje_.
 */
function _trocearTexto255_(texto, n) {
  var partes = [];
  for (var i = 0; i < n; i++) {
    partes.push(texto.substring(i * 255, (i + 1) * 255));
  }
  return partes;
}
