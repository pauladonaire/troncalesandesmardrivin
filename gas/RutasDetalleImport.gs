// ============================================================
// ARCHIVO GAS: RutasDetalleImport.gs  (tipo: Script de Apps Script)
// INSTRUCCIÓN: En el editor de GAS, crear un nuevo archivo de script
//              con el nombre "RutasDetalleImport" y pegar este contenido
// ============================================================

/**
 * Reemplaza TODO el contenido de la planilla RUTAS_DETALLE
 * (Detalle-RutasMaestras) a partir del JSON crudo de la API INTERNA del TMS
 * de Drivin (GET /api/full/v3/organizations/<id>/master_routes.json, visible
 * pegando esa URL o mirando la pestaña Red del navegador en
 * tms.driv.in/app/settings/master_routes). Es un reemplazo manual (pegar y
 * confirmar) mientras no se confirme un endpoint equivalente en la API
 * externa ya integrada (CONFIG.DRIVIN.BASE_URL) que permita automatizarlo
 * sin depender de una sesión de navegador. Requiere rol ADMIN_GENERAL o
 * ADMIN_TRAFICO.
 */
function actualizarRutasDetalleDesdeJSON(token, jsonTexto) {
  var session = validateSession(token);
  if (!session) return { ok: false, error: 'Sesión inválida o expirada' };
  if (session.rol !== 'ADMIN_GENERAL' && session.rol !== 'ADMIN_TRAFICO') {
    return { ok: false, error: 'Sin permisos para esta operación' };
  }

  try {
    var parsed = parsearJsonMasterRoutesDrivin_(jsonTexto);
    if (parsed.filas.length === 0) {
      return { ok: false, error: 'No se encontraron paradas en el JSON pegado (¿es el JSON completo de master_routes.json?)' };
    }

    var cfg  = CONFIG.SHEETS.RUTAS_DETALLE;
    var hoja = sheetsPrimeraHoja_(cfg.id);

    sheetsClear_(cfg.id, hoja + '!A2:J200000');
    sheetsWrite_(cfg.id, hoja + '!A2', parsed.filas);
    sheetsRecortarFilas_(cfg.id, hoja, parsed.filas.length + 1);

    return {
      ok: true,
      rutas: parsed.totalRutas,
      paradas: parsed.totalParadas,
      rutasSinParadas: parsed.rutasSinParadas
    };
  } catch (e) {
    return { ok: false, error: 'Error al parsear/guardar: ' + e.message };
  }
}

/**
 * Parsea el JSON:API de master_routes.json (data[] = rutas maestras,
 * included[] = check_points/schemas/etc. referenciados) y arma las filas de
 * RUTAS_DETALLE: id_ruta_maestra, codigo_ruta_maestra, nombre_ruta_maestra,
 * esquema, posicion_parada, nombre_parada, lat, lng, hora_inicio,
 * duracion_minutos — mismo orden de columnas que ya lee
 * buscarParadasRutaMaestra_ en Aker.gs.
 */
function parsearJsonMasterRoutesDrivin_(jsonTexto) {
  var json      = JSON.parse(jsonTexto);
  var data      = json.data || [];
  var included  = json.included || [];

  var checkpointsPorId = {};
  var schemasPorId     = {};
  included.forEach(function(inc) {
    if (inc.type === 'check_point') checkpointsPorId[inc.id] = inc.attributes || {};
    else if (inc.type === 'schema') schemasPorId[inc.id] = inc.attributes || {};
  });

  var filas = [];
  var rutasSinParadas = 0;

  data.forEach(function(ruta) {
    if (ruta.type !== 'master_route') return;
    var attrs   = ruta.attributes || {};
    var codigo  = attrs.code || '';
    if (!codigo) return;
    var nombre  = attrs.name || '';

    var schemaRef = ruta.relationships && ruta.relationships.schema && ruta.relationships.schema.data;
    var esquema   = (schemaRef && schemasPorId[schemaRef.id]) ? (schemasPorId[schemaRef.id].code || '') : '';

    var cpRefs  = (ruta.relationships && ruta.relationships.check_points && ruta.relationships.check_points.data) || [];
    var paradas = cpRefs.map(function(ref) { return checkpointsPorId[ref.id]; }).filter(Boolean);

    if (paradas.length === 0) { rutasSinParadas++; return; }

    paradas.sort(function(a, b) { return (Number(a.position) || 0) - (Number(b.position) || 0); });

    paradas.forEach(function(p) {
      filas.push([
        String(ruta.id || attrs.id || ''),
        codigo,
        nombre,
        esquema,
        Number(p.position) || '',
        p.name || '',
        latLngAEnteroFijo_(p.lat),
        latLngAEnteroFijo_(p.lng),
        normalizarHoraDrivin_(p.start_time),
        (p.duration || p.duration === 0) ? p.duration : ''
      ]);
    });
  });

  return {
    filas:           filas,
    totalRutas:      data.length,
    totalParadas:    filas.length,
    rutasSinParadas: rutasSinParadas
  };
}

/**
 * RUTAS_DETALLE guarda lat/lng como entero fijo ×1e9 (ver
 * parsearCoordenadaAker_ en Aker.gs), no como decimal. El JSON de Drivin
 * trae decimal directo (ej: -32.929174549).
 */
function latLngAEnteroFijo_(valor) {
  var num = Number(valor);
  if (!num && num !== 0) return '';
  return Math.round(num * 1e9);
}

/**
 * El JSON de Drivin trae "HH:MM" (sin segundos) o null. RUTAS_DETALLE espera
 * "HH:MM:SS" (ver combinarFechaConHora_ en Aker.gs) o vacío si la parada no
 * tiene horario propio.
 */
function normalizarHoraDrivin_(valor) {
  var s = String(valor || '').trim();
  if (!s) return '';
  var m = s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return '';
  var hh = m[1].length === 1 ? '0' + m[1] : m[1];
  return hh + ':' + m[2] + ':' + (m[3] || '00');
}
