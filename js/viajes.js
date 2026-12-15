// viajes.js

let SESSION    = null;
let planCreado = null;
let codigoDespacho = '';
const filaRefs = {}; // { idx: { dir, veh, arr, prov, ruta, cond, cond2, rutaFiltro } }
const msRefs   = {}; // { 'ms-costo-1': multiSelectRef, 'ms-ingreso-1': multiSelectRef }

// ── Caché localStorage ──

const CACHE_KEY    = 'troncales_datosMaestros';
const CACHE_TTL_MS = 30 * 60 * 1000;

function cargarDesdeCacheOGAS() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const { timestamp, data } = JSON.parse(raw);
    if (Date.now() - timestamp < CACHE_TTL_MS) return { fromCache: true, data };
  } catch(e) {}
  return null;
}

function guardarEnCache(data) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ timestamp: Date.now(), data }));
  } catch(e) {}
}

// ── Loader con feedback ──

let loaderInterval = null;
let loaderSeconds  = 0;

function iniciarLoaderConFeedback() {
  const loaderTxt    = document.getElementById('initLoaderTxt');
  const loaderSubtxt = document.getElementById('initLoaderSubtxt');
  loaderSeconds = 0;
  loaderInterval = setInterval(() => {
    loaderSeconds++;
    if (loaderTxt) loaderTxt.textContent = 'Cargando datos maestros... (' + loaderSeconds + 's)';
    if (loaderSeconds === 8 && loaderSubtxt)
      loaderSubtxt.textContent = 'Esto puede demorar unos segundos en el primer acceso del día.';
    if (loaderSeconds === 20 && loaderSubtxt)
      loaderSubtxt.textContent = 'Conectando con Google Apps Script, por favor esperá...';
    if (loaderSeconds === 90) {
      clearInterval(loaderInterval);
      loaderInterval = null;
      if (loaderSubtxt) loaderSubtxt.innerHTML = 'La conexión está tardando más de lo esperado. <button onclick="location.reload()" style="color:#01feff;background:none;border:1px solid #01feff;padding:4px 12px;border-radius:4px;cursor:pointer;margin-left:8px;">Reintentar</button>';
    }
  }, 1000);
}

function detenerLoader() {
  if (loaderInterval) { clearInterval(loaderInterval); loaderInterval = null; }
}

async function refrescarDatosSilencioso() {
  try {
    const res = await gasCallDatosMaestros();
    if (res.ok !== false) {
      guardarEnCache(res);
      if (!Object.keys(filaRefs).length) {
        window.DATOS = res;
      } else {
        mostrarToast('Datos maestros actualizados. Serán aplicados en la próxima carga.');
      }
    }
  } catch(e) {}
}

// ── Init ──

document.addEventListener('DOMContentLoaded', async () => {
  SESSION = requireSession();
  if (!SESSION) return;
  window.SESSION = SESSION;
  document.getElementById('userName').textContent     = SESSION.nombre_completo;
  document.getElementById('userRolBadge').textContent = SESSION.rol;

  const cached = cargarDesdeCacheOGAS();

  if (cached) {
    window.DATOS = cached.data;
    console.log('Datos maestros desde localStorage (caché)');
    document.getElementById('initLoader').style.display = 'none';
    document.getElementById('contenido').style.display  = 'block';
    inicializarPaso1();
    _mostrarResumenDatos(cached.data);
    refrescarDatosSilencioso();
  } else {
    document.getElementById('initLoader').style.display = 'flex';
    document.getElementById('contenido').style.display  = 'none';
    iniciarLoaderConFeedback();
    try {
      const res = await gasCallDatosMaestros((msg) => {
        const sub = document.getElementById('initLoaderSubtxt');
        if (sub) sub.textContent = msg;
      });
      detenerLoader();
      if (res.ok === false) throw new Error(res.error || 'Error al cargar datos maestros');
      window.DATOS = res;
      guardarEnCache(res);
      document.getElementById('initLoader').style.display = 'none';
      document.getElementById('contenido').style.display  = 'block';
      inicializarPaso1();
      _mostrarResumenDatos(res);
    } catch (e) {
      detenerLoader();
      document.getElementById('initLoader').style.display = 'none';
      document.getElementById('initError').textContent    = 'Error al cargar datos: ' + e.message;
      document.getElementById('initError').style.display  = 'block';
    }
  }
});

function _mostrarResumenDatos(datos) {
  const el = document.getElementById('resumenDatos');
  if (!el) return;
  el.innerHTML =
    '<span>' + (datos.direcciones  ? datos.direcciones.length  : 0) + ' direcciones</span>' +
    '<span>' + (datos.flota        ? datos.flota.length        : 0) + ' vehículos</span>'   +
    '<span>' + (datos.tripulantes  ? datos.tripulantes.length  : 0) + ' conductores</span>' +
    '<span>' + (datos.socios       ? datos.socios.length       : 0) + ' socios</span>';
  el.style.display = 'flex';
}

// ── PASO 1 ──

function inicializarPaso1() {
  renderSteps(1);
  document.getElementById('paso1').classList.add('active');

  // Sync visible para TODOS los roles (Mejora 6/14)
  const secSync = document.getElementById('secSyncViajes');
  if (secSync) secSync.style.display = 'block';
  const sbSync = document.getElementById('sbSyncItems');
  if (sbSync) sbSync.style.display = 'block';

  if (SESSION.rol === 'ADMIN_GENERAL') {
    const sbAdmin = document.getElementById('sbAdminLink');
    const sbDiv   = document.getElementById('sbAdminDivider');
    if (sbAdmin) sbAdmin.style.display = 'flex';
    if (sbDiv)   sbDiv.style.display   = 'block';
  }
  const sbRutas        = document.getElementById('sbRutasLink');
  const sbArrastres    = document.getElementById('sbArrastresLink');
  const sbReportes     = document.getElementById('sbReportesLink');
  const sbDatosDivider = document.getElementById('sbDatosDivider');
  if (sbRutas)        sbRutas.style.display        = 'flex';
  if (sbArrastres)    sbArrastres.style.display    = 'flex';
  if (sbDatosDivider) sbDatosDivider.style.display = 'block';
  if (sbReportes) sbReportes.style.display = 'flex';
  if (SESSION.rol === 'ADMIN_GENERAL' || SESSION.rol === 'ADMIN_TRAFICO') {
    const sbParadas = document.getElementById('sbParadasLink');
    if (sbParadas) sbParadas.style.display = 'flex';
    const sbAkerErrores = document.getElementById('sbAkerErroresLink');
    if (sbAkerErrores) sbAkerErrores.style.display = 'flex';
  }
  if (SESSION.rol !== 'ADMIN_GENERAL' && SESSION.rol !== 'ADMIN_TRAFICO') {
    const hoy = new Date().toISOString().split('T')[0];
    document.getElementById('fechaViaje').min      = hoy;
    document.getElementById('fechaMaxEntrega').min = hoy;
  }
  document.getElementById('formPlan').addEventListener('submit', submitCrearPlan);
}

function submitCrearPlan(e) {
  e.preventDefault();
  const errEl = document.getElementById('errorPlan');
  errEl.textContent = '';
  const nombre     = document.getElementById('nombrePlan').value.trim();
  const fecha      = document.getElementById('fechaViaje').value;
  const pais       = document.getElementById('pais').value;
  const fechaMax   = document.getElementById('fechaMaxEntrega').value;
  const mesa       = document.getElementById('mesaAker').value;
  const schemaCode = pais === 'argentina' ? 'CL-ARG' : 'CL-CHILE';
  planCreado = { nombre, fecha, fechaMaxEntrega: fechaMax, schemaCode, pais, mesa };
  transicionarPaso(2);
}

// ── PASO 2 ──

function generarFilas() {
  const cantidad = parseInt(document.getElementById('cantidadFilas').value, 10);
  if (!cantidad || cantidad < 1 || cantidad > 50) { alert('Ingresá una cantidad entre 1 y 50.'); return; }
  for (const k in filaRefs) delete filaRefs[k];
  const now = new Date();
  const pad = n => String(n).padStart(2, '0');
  codigoDespacho = `${String(now.getFullYear()).slice(-2)}${pad(now.getMonth()+1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}-${SESSION.iniciales}`;
  const tbody = document.getElementById('tripsTbody');
  tbody.innerHTML = '';
  for (let i = 0; i < cantidad; i++) tbody.appendChild(crearFila(i));
  document.getElementById('tablaSection').style.display    = 'block';
  document.getElementById('btnCargarViajes').style.display = 'inline-flex';
  document.getElementById('validacionError').style.display = 'none';
}

function getRutasOpciones(filtroProveedor) {
  const all = (window.DATOS.rutas || []).map(r => {
    const vals    = Object.values(r);
    const nombre  = String(vals[0] || '');
    const prov    = String(vals[1] || '');
    const km      = String(r.KM      || vals[2] || '').trim();
    const origen  = String(r.ORIGEN  || vals[3] || '').trim();
    const destino = String(r.DESTINO || vals[4] || '').trim();
    const kmOrigenDestino = [km, origen, destino].join(',');
    return { value: nombre, label: nombre + (prov ? ' [' + prov + ']' : ''), rutaProv: prov, extra: { kmOrigenDestino } };
  });
  if (!filtroProveedor) return all;
  const norm = filtroProveedor.toLowerCase();
  return all.filter(r => r.rutaProv.toLowerCase() === norm || r.rutaProv === '');
}

function crearFila(idx) {
  const tr = document.createElement('tr');
  tr.dataset.idx = idx;
  tr.innerHTML = `
    <td class="col-del"><button class="btn-del-row" onclick="eliminarFila(this)" title="Eliminar fila">×</button></td>
    <td class="col-despacho"><input type="text" class="f-despacho" value="${escapeHtml(codigoDespacho + '-' + (idx + 1))}" readonly></td>
    <td class="col-alt"><input type="text" class="f-alt" data-campo="codigoAlternativo" placeholder="*"></td>
    <td class="col-uni"><input type="number" class="f-uni1" min="1" step="1" placeholder="*"></td>
    <td class="col-uni"><input type="number" class="f-uni2" min="0" step="1" placeholder="0" readonly title="Se completa solo con el KM de la Ruta Maestra elegida"></td>
    <td class="col-uni"><input type="number" class="f-uni3" min="0" step="1" placeholder="0"></td>
    <td class="col-dir"      id="td-dir-${idx}"></td>
    <td class="col-vehiculo" id="td-veh-${idx}"></td>
    <td class="col-arrastre" id="td-arr-${idx}"></td>
    <td class="col-empleador" id="td-emp-${idx}"><span class="empleador-value text-muted">—</span></td>
    <td class="col-etiqueta"  id="td-costo-${idx}"><span class="no-etiquetas text-muted">—</span></td>
    <td class="col-proveedor" id="td-prov-${idx}"></td>
    <td class="col-etiqueta"  id="td-ingreso-${idx}"><span class="no-etiquetas text-muted">—</span></td>
    <td class="col-ruta"      id="td-ruta-${idx}"></td>
    <td class="col-conductor" id="td-cond-${idx}"></td>
    <td class="col-conductor" id="td-cond2-${idx}"></td>
    <td class="col-descripcion"><input type="text" class="f-desc" placeholder="Opcional"></td>
  `;

  const tripOpciones = mapTripulantesAOpciones(window.DATOS.tripulantes);

  const refs = {};

  refs.dir = crearDropdownSimple({
    opciones: (window.DATOS.direcciones || []).map(d => ({
      value: d.code,
      labelCorto: d.code,
      label: '[' + d.code + '] — ' + (d.name || '') + ' | ' + (d.address1 || '') + ', ' + (d.city || '')
    })),
    placeholder:  'Buscar dirección... *',
    mensajeVacio: 'No hay direcciones cargadas',
    onChange: () => {}
  });

  refs.veh = crearDropdownSimple({
    opciones: (window.DATOS.flota || [])
      .filter(v => v.is_active === true || String(v.is_active).toLowerCase() === 'true')
      .map(v => ({
        value: v.code,
        labelCorto: v.code,
        label: v.code + (v.description ? ' — ' + v.description : '') + ' | ' + (v.employer_name || 'Sin empleador')
      })),
    placeholder:      'Buscar vehículo... *',
    mensajeVacio:     'No hay vehículos disponibles',
    deshabilitadosFn: () => Object.keys(filaRefs)
      .filter(k => Number(k) !== idx)
      .map(k => filaRefs[k]?.veh?.getValue())
      .filter(Boolean),
    onChange: (value) => onVehiculoChange(idx, value)
  });

  refs.arr = crearDropdownSimple({
    opciones: (window.DATOS.arrastres || []).map(a => {
      const vals = Object.values(a);
      const v = String(vals[0] || '');
      return { value: v, label: v + (vals[1] ? ' — ' + vals[1] : '') };
    }),
    placeholder:  '— arrastre —',
    mensajeVacio: 'No hay arrastres cargados',
    onChange: () => {}
  });

  refs.prov = crearDropdownSimple({
    opciones: (window.DATOS.socios || [])
      .filter(s => String(s.type || '').toLowerCase() === 'supplier')
      .map(s => ({ value: s.name || '', label: s.name || '' })),
    placeholder:  'Buscar proveedor... *',
    mensajeVacio: 'No hay proveedores disponibles',
    onChange: (value) => onProveedorChange(idx, value)
  });

  refs.ruta = crearDropdownSimple({
    opciones:     getRutasOpciones(''),
    placeholder:  'Buscar ruta... *',
    mensajeVacio: 'No hay rutas maestras cargadas',
    onChange: () => onRutaChange(idx)
  });

  refs.cond = crearDropdownSimple({
    opciones:         tripOpciones,
    placeholder:      'Buscar conductor... *',
    mensajeVacio:     'No hay conductores disponibles',
    deshabilitadosFn: () => getConductoresYaUsados(idx, 'conductor'),
    validarSeleccion: (opcion) => validarConductorDelEmpleador(idx, opcion),
    onChange: () => {}
  });

  refs.cond2 = crearDropdownSimple({
    opciones:         tripOpciones,
    placeholder:      '2do conductor...',
    mensajeVacio:     'No hay conductores disponibles',
    deshabilitadosFn: () => getConductoresYaUsados(idx, 'segundoConductor'),
    validarSeleccion: (opcion) => validarConductorDelEmpleador(idx, opcion),
    onChange: () => {}
  });

  filaRefs[idx] = refs;

  tr.querySelector(`#td-dir-${idx}`).appendChild(refs.dir.contenedor);
  tr.querySelector(`#td-veh-${idx}`).appendChild(refs.veh.contenedor);
  tr.querySelector(`#td-arr-${idx}`).appendChild(refs.arr.contenedor);
  tr.querySelector(`#td-prov-${idx}`).appendChild(refs.prov.contenedor);
  tr.querySelector(`#td-ruta-${idx}`).appendChild(refs.ruta.contenedor);
  tr.querySelector(`#td-cond-${idx}`).appendChild(refs.cond.contenedor);
  tr.querySelector(`#td-cond2-${idx}`).appendChild(refs.cond2.contenedor);
  return tr;
}

// ── Eliminar fila ──

function eliminarFila(btn) {
  const tr  = btn.closest('tr');
  const idx = Number(tr.dataset.idx);
  delete filaRefs[idx];
  tr.remove();
  if (!document.querySelector('#tripsTbody tr')) {
    document.getElementById('tablaSection').style.display    = 'none';
    document.getElementById('btnCargarViajes').style.display = 'none';
  }
}

// ── Dropdown buscable unificado (Mejora 9) ──

function crearDropdownBuscable({ inputClass = '', placeholder = '', opcionesFn, onChange = null, deshabilitadosFn = null }) {
  const wrap  = document.createElement('div');
  wrap.className = 'dropdown-wrap';

  const input = document.createElement('input');
  input.type         = 'text';
  input.className    = 'dropdown-input' + (inputClass ? ' ' + inputClass : '');
  input.placeholder  = placeholder;
  input.autocomplete = 'off';
  input.dataset.value = '';

  const list = document.createElement('div');
  list.className = 'dropdown-list';

  function poblar(q) {
    list.innerHTML = '';
    const opciones      = opcionesFn ? opcionesFn() : [];
    const deshabilitados = deshabilitadosFn ? deshabilitadosFn() : [];
    const norm      = q.trim().toLowerCase();
    const filtradas = norm ? opciones.filter(o => o.label.toLowerCase().includes(norm)) : opciones;

    if (!filtradas.length) {
      const el = document.createElement('div');
      el.className = 'dropdown-option no-results';
      el.textContent = 'Sin resultados';
      list.appendChild(el);
      return;
    }
    filtradas.slice(0, 120).forEach(opcion => {
      const el       = document.createElement('div');
      const disabled = deshabilitados.includes(opcion.value);
      el.className   = 'dropdown-option' + (disabled ? ' disabled' : '');
      el.textContent = opcion.label;
      if (disabled) {
        el.title = 'Ya seleccionado en otra fila';
      } else {
        el.addEventListener('mousedown', e => {
          e.preventDefault();
          input.dataset.value = opcion.value;
          input.value = opcion.labelCorto || opcion.label;
          if (opcion.extra !== undefined) input.dataset.extra = JSON.stringify(opcion.extra);
          list.classList.remove('open');
          input.classList.remove('error');
          if (onChange) onChange(opcion.value, opcion.label, opcion);
        });
      }
      list.appendChild(el);
    });
  }

  input.addEventListener('focus', () => { poblar(input.value); abrirDropdown(input, list); });
  input.addEventListener('input', () => { input.dataset.value = ''; poblar(input.value); abrirDropdown(input, list); });
  input.addEventListener('blur',  () => setTimeout(() => {
    list.classList.remove('open');
    if (!input.dataset.value) input.value = '';
  }, 160));

  wrap.appendChild(input);
  wrap.appendChild(list);

  return {
    wrap,
    input,
    getValue:   () => input.dataset.value || '',
    getExtra:   () => { try { return JSON.parse(input.dataset.extra || '{}'); } catch { return {}; } },
    setValue:   (v, label) => { input.dataset.value = v; input.value = label || v; },
    clearValue: () => { input.dataset.value = ''; input.value = ''; }
  };
}

function abrirDropdown(inputEl, listaEl) {
  const rect = inputEl.getBoundingClientRect();
  listaEl.style.top   = (rect.bottom + 2) + 'px';
  listaEl.style.left  = rect.left + 'px';
  listaEl.style.width = Math.max(rect.width, 240) + 'px';
  listaEl.classList.add('open');
}

// ── Dropdown Simple (selección única con búsqueda, panel en body) ──

function crearDropdownSimple({ opciones = [], placeholder = 'Seleccionar...', mensajeVacio = 'Sin opciones disponibles', onChange = () => {}, deshabilitadosFn = null }) {

  let opcionesActuales    = opciones.slice();
  let valorSeleccionado   = '';
  let labelSeleccionado   = '';
  let opcionSeleccionada  = null;
  let deshabilitado       = false;

  const contenedor = document.createElement('div');
  contenedor.className = 'ds-contenedor';

  const trigger = document.createElement('div');
  trigger.className   = 'ds-trigger';
  trigger.textContent = placeholder;
  contenedor.appendChild(trigger);

  const panel = document.createElement('div');
  panel.className     = 'ds-panel';
  panel.style.display = 'none';
  document.body.appendChild(panel);

  const inputBusqueda = document.createElement('input');
  inputBusqueda.type        = 'text';
  inputBusqueda.className   = 'ds-busqueda';
  inputBusqueda.placeholder = 'Buscar...';
  inputBusqueda.autocomplete = 'off';
  panel.appendChild(inputBusqueda);

  const listaItems = document.createElement('div');
  listaItems.className = 'ds-lista';
  panel.appendChild(listaItems);

  function renderItems(filtro) {
    listaItems.innerHTML = '';
    const deshabilitados = deshabilitadosFn ? deshabilitadosFn() : [];
    const norm = (filtro || '').trim().toLowerCase();
    const filtradas = norm
      ? opcionesActuales.filter(o => o.label.toLowerCase().includes(norm))
      : opcionesActuales;

    if (filtradas.length === 0) {
      const msg = document.createElement('div');
      msg.className   = 'ds-vacio';
      msg.textContent = opcionesActuales.length === 0 ? mensajeVacio : 'Sin resultados para "' + filtro + '"';
      listaItems.appendChild(msg);
      return;
    }

    filtradas.forEach(opcion => {
      const disabled = deshabilitados.includes(opcion.value);
      const item = document.createElement('div');
      item.className = 'ds-item'
        + (opcion.value === valorSeleccionado ? ' ds-item-activo' : '')
        + (disabled ? ' ds-item-disabled' : '');
      item.textContent = opcion.label;
      if (disabled) {
        item.title = 'Ya seleccionado en otra fila';
      } else {
        item.addEventListener('mousedown', e => {
          e.preventDefault();
          valorSeleccionado  = opcion.value;
          labelSeleccionado  = opcion.labelCorto || opcion.label;
          opcionSeleccionada = opcion;
          trigger.textContent = labelSeleccionado;
          trigger.classList.add('ds-trigger-seleccionado');
          trigger.classList.remove('error');
          cerrar();
          onChange(opcion.value, opcion.label, opcion);
        });
      }
      listaItems.appendChild(item);
    });
  }

  function posicionar() {
    const rect = trigger.getBoundingClientRect();
    panel.style.position = 'fixed';
    panel.style.top      = (rect.bottom + 4) + 'px';
    panel.style.left     = rect.left + 'px';
    panel.style.width    = Math.max(rect.width, 260) + 'px';
    panel.style.zIndex   = '9999';
  }

  function abrir() {
    if (deshabilitado) return;
    inputBusqueda.value = '';
    renderItems('');
    posicionar();
    panel.style.display = 'flex';
    inputBusqueda.focus();
  }

  function cerrar() { panel.style.display = 'none'; }

  trigger.addEventListener('click', e => {
    e.stopPropagation();
    panel.style.display === 'none' ? abrir() : cerrar();
  });

  inputBusqueda.addEventListener('input', () => renderItems(inputBusqueda.value));

  document.addEventListener('click', e => {
    if (!contenedor.contains(e.target) && !panel.contains(e.target)) cerrar();
  });

  window.addEventListener('scroll', () => {
    if (panel.style.display !== 'none') posicionar();
  }, true);

  return {
    contenedor,
    wrap:     contenedor,     // alias para compatibilidad con código existente
    input:    trigger,        // alias para toggleError en validación
    getValue:  () => valorSeleccionado,
    getLabel:  () => labelSeleccionado,
    getExtra:  () => opcionSeleccionada ? (opcionSeleccionada.extra || {}) : {},
    setValue(value, labelOverride) {
      const opcion = opcionesActuales.find(o => o.value === value);
      if (opcion) {
        valorSeleccionado  = opcion.value;
        labelSeleccionado  = labelOverride || opcion.labelCorto || opcion.label;
        opcionSeleccionada = opcion;
        trigger.textContent = labelSeleccionado;
        trigger.classList.add('ds-trigger-seleccionado');
        trigger.classList.remove('ds-trigger-invalido', 'error');
        onChange(opcion.value, opcion.label, opcion);
        return true;
      }
      if (value) {
        valorSeleccionado  = value;
        labelSeleccionado  = labelOverride || value;
        opcionSeleccionada = null;
        trigger.textContent = labelSeleccionado;
        trigger.classList.remove('ds-trigger-seleccionado');
        trigger.classList.add('ds-trigger-invalido');
      }
      return false;
    },
    setOpciones(nuevasOpciones) {
      opcionesActuales = nuevasOpciones.slice();
      if (panel.style.display !== 'none') renderItems(inputBusqueda.value);
    },
    removerOpcion(value) {
      opcionesActuales = opcionesActuales.filter(o => o.value !== value);
    },
    agregarOpcion(opcion) {
      if (!opcionesActuales.find(o => o.value === opcion.value)) {
        opcionesActuales.push(opcion);
        opcionesActuales.sort((a, b) => a.label.localeCompare(b.label));
      }
    },
    reset() {
      valorSeleccionado  = '';
      labelSeleccionado  = '';
      opcionSeleccionada = null;
      trigger.textContent = placeholder;
      trigger.classList.remove('ds-trigger-seleccionado', 'ds-trigger-invalido', 'error');
      cerrar();
    },
    disable() { deshabilitado = true;  trigger.classList.add('ds-trigger-disabled'); },
    enable()  { deshabilitado = false; trigger.classList.remove('ds-trigger-disabled'); }
  };
}

// ── Conductores sin duplicar (Mejora 16) ──

function getConductoresYaUsados(filaIdx, campo) {
  const usados = new Set();
  Object.keys(filaRefs).forEach(k => {
    const i = Number(k);
    const r = filaRefs[i];
    if (!r) return;
    const c1 = r.cond?.getValue();
    const c2 = r.cond2?.getValue();
    if (i === filaIdx) {
      if (campo === 'conductor'       && c2) usados.add(c2);
      if (campo === 'segundoConductor' && c1) usados.add(c1);
    } else {
      if (c1) usados.add(c1);
      if (c2) usados.add(c2);
    }
  });
  return Array.from(usados);
}

// ── Vehículos/patentes sin duplicar en el mismo plan ──

function getPatentesRepetidas() {
  const conteo = {};
  Object.keys(filaRefs).forEach(k => {
    const v = filaRefs[k]?.veh?.getValue();
    if (v) conteo[v] = (conteo[v] || 0) + 1;
  });
  return new Set(Object.keys(conteo).filter(v => conteo[v] > 1));
}

function marcarPatentesDuplicadas() {
  const repetidas = getPatentesRepetidas();
  document.querySelectorAll('#tripsTbody tr').forEach(tr => {
    const idx  = Number(tr.dataset.idx);
    const refs = filaRefs[idx] || {};
    const v    = refs.veh?.getValue();
    if (v && repetidas.has(v)) refs.veh?.input?.classList.add('error');
  });
  return repetidas.size > 0;
}

// ── Vehículo ──

function onVehiculoChange(idx, code) {
  actualizarEmpleador(idx, code);
  actualizarEtiquetasCosto(idx, code);
  actualizarConductoresDisponibles(idx);
}

// Driv.in permite mezclar conductores de cualquier empleador en un vehículo,
// pero para liquidar después no corresponde — se limita el combo de
// conductores a los que tienen el mismo empleador que el vehículo elegido.
// Si ningún conductor sincronizado tiene ese dato cargado, no se bloquea:
// se muestran todos (ver getConductoresDelEmpleador en componentes.js).
//
// Importante: solo se resetea un conductor que YA era válido (existe en
// Driv.in) y quedó afuera del nuevo filtro de empleador. Un valor crudo
// importado del Excel que nunca matcheó un conductor real NO se toca acá
// — debe seguir visible en naranja para poder corregirlo a mano.
function actualizarConductoresDisponibles(idx) {
  const refs = filaRefs[idx];
  if (!refs) return;
  const empleador = getEmpleadorDeFila(idx);
  const opciones  = mapTripulantesAOpciones(getConductoresDelEmpleador(empleador));
  const esConductorSincronizado = (nombre) => (window.DATOS.tripulantes || []).some(t => t.nombre_completo === nombre);

  if (refs.cond) {
    const prev = refs.cond.getValue();
    refs.cond.setOpciones(opciones);
    if (prev && esConductorSincronizado(prev) && !opciones.some(o => o.value === prev)) refs.cond.reset();
  }
  if (refs.cond2) {
    const prev2 = refs.cond2.getValue();
    refs.cond2.setOpciones(opciones);
    if (prev2 && esConductorSincronizado(prev2) && !opciones.some(o => o.value === prev2)) refs.cond2.reset();
  }
}

// Bloquea la selección manual de un conductor que no pertenece al empleador
// del vehículo de la fila (solo cuando ambos datos están disponibles).
function validarConductorDelEmpleador(idx, opcion) {
  const empVehiculo   = getEmpleadorDeFila(idx);
  const empConductor  = opcion?.extra?.employer || '';
  if (empVehiculo && empConductor && empVehiculo.trim().toLowerCase() !== empConductor.trim().toLowerCase()) {
    alert(`"${opcion.labelCorto || opcion.label}" pertenece a "${empConductor}", distinto del empleador del vehículo ("${empVehiculo}"). No se puede asignar.`);
    return false;
  }
  return true;
}

function getEmpleadorDeVehiculo(code) {
  if (!code) return '';
  const v = (window.DATOS.flota || []).find(v => v.code === code);
  return v ? (v.employer_name || '') : '';
}

function actualizarEmpleador(idx, code) {
  const td  = document.getElementById('td-emp-' + idx);
  if (!td) return;
  const emp = getEmpleadorDeVehiculo(code);
  td.dataset.empleador = emp || '';
  if (!code) {
    td.innerHTML = '<span class="empleador-value text-muted">—</span>';
  } else if (emp) {
    td.innerHTML = `<span class="empleador-value text-muted">${escapeHtml(emp)}</span>`;
  } else {
    td.innerHTML = `<div class="empleador-warn">⚠ Sin employer — actualizar en Driv.in</div>`;
  }
}

function getEmpleadorDeFila(idx) {
  return document.getElementById('td-emp-' + idx)?.dataset.empleador || '';
}

// ── Vigencia (Mejora 15) ──

function estaVigente(vigenciaDesde, vigenciaHasta) {
  if (!vigenciaDesde || !vigenciaHasta) return false;
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const desde = parsearFecha(vigenciaDesde);
  const hasta  = parsearFecha(vigenciaHasta);
  if (!desde || !hasta) return false;
  return hoy >= desde && hoy <= hasta;
}

function parsearFecha(valor) {
  if (!valor) return null;
  const str = String(valor).trim();
  const m1 = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m1) return new Date(+m1[3], +m1[2] - 1, +m1[1]);
  const m2 = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m2) return new Date(+m2[1], +m2[2] - 1, +m2[3]);
  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d;
}

// ── Etiquetas Costo — vehículo → employer → col M(12) → col AA(26) (Mejora 7) ──

function actualizarEtiquetasCosto(idx, vehiculoCode) {
  const td = document.getElementById('td-costo-' + idx);
  if (!td) return;
  td.innerHTML = '';
  const emp = getEmpleadorDeVehiculo(vehiculoCode);
  if (!emp) {
    td.innerHTML = '<span class="no-etiquetas text-muted">Sin costos cargados para este empleador</span>';
    return;
  }
  const norm  = emp.trim().toLowerCase();
  const nombresVistosCosto = new Set();
  const items = [];
  (window.DATOS.esquemasCostos || []).slice(1)
    .filter(r => {
      const schemaName = String(r[1]  || '').trim().toLowerCase();
      const employer   = String(r[12] || '').trim().toLowerCase();
      return schemaName === norm || employer === norm;
    })
    .forEach(r => {
      const nombre = String(r[26] || '').trim();
      if (!nombre || nombresVistosCosto.has(nombre)) return;
      nombresVistosCosto.add(nombre);
      const outputTag  = String(r[22] || '').trim();
      const outputTag2 = String(r[23] || '').trim();
      items.push({ nombre, outputTag, outputTag2, estado: getEstadoTarifa(outputTag, outputTag2) });
    });
  items.sort((a, b) => {
    const p = { vigente: 0, 'sin-periodo': 1, vencida: 2 };
    return (p[a.estado] ?? 1) !== (p[b.estado] ?? 1)
      ? (p[a.estado] ?? 1) - (p[b.estado] ?? 1)
      : a.nombre.localeCompare(b.nombre);
  });
  if (!items.length) {
    td.innerHTML = '<span class="no-etiquetas text-muted">Sin costos cargados para este empleador</span>';
    return;
  }
  const msId = `ms-costo-${idx}`;
  let ms;
  ms = crearMultiSelect({
    opciones:     items,
    placeholder:  'Etiquetas costo...',
    mensajeVacio: 'Sin costos cargados para este empleador',
    onChange:     (vals) => { ms.contenedor.dataset.selected = JSON.stringify(vals); }
  });
  ms.contenedor.id             = msId;
  ms.contenedor.dataset.selected = '[]';
  msRefs[msId] = ms;
  td.appendChild(ms.contenedor);
}

// ── Etiquetas Ingreso — proveedor → col L(11) → col AA(26) (Mejora 7) ──

function actualizarEtiquetasIngreso(idx, proveedorNombre) {
  const td = document.getElementById('td-ingreso-' + idx);
  if (!td) return;
  td.innerHTML = '';
  if (!proveedorNombre) {
    td.innerHTML = '<span class="no-etiquetas text-muted">Seleccioná un proveedor primero</span>';
    return;
  }
  const norm  = proveedorNombre.trim().toLowerCase();
  const nombresVistosIngreso = new Set();
  const items = [];
  (window.DATOS.esquemasIngresos || []).slice(1)
    .filter(r => {
      const schemaName   = String(r[1]  || '').trim().toLowerCase();
      const supplierName = String(r[11] || '').trim().toLowerCase();
      return schemaName === norm || supplierName === norm;
    })
    .forEach(r => {
      const nombre = String(r[26] || '').trim();
      if (!nombre || nombresVistosIngreso.has(nombre)) return;
      nombresVistosIngreso.add(nombre);
      const outputTag  = String(r[22] || '').trim();
      const outputTag2 = String(r[23] || '').trim();
      items.push({ nombre, outputTag, outputTag2, estado: getEstadoTarifa(outputTag, outputTag2) });
    });
  items.sort((a, b) => {
    const p = { vigente: 0, 'sin-periodo': 1, vencida: 2 };
    return (p[a.estado] ?? 1) !== (p[b.estado] ?? 1)
      ? (p[a.estado] ?? 1) - (p[b.estado] ?? 1)
      : a.nombre.localeCompare(b.nombre);
  });
  if (!items.length) {
    td.innerHTML = '<span class="no-etiquetas text-muted">Sin tarifas cargadas para este proveedor</span>';
    return;
  }
  const msId = `ms-ingreso-${idx}`;
  let ms;
  ms = crearMultiSelect({
    opciones:     items,
    placeholder:  'Etiquetas ingreso...',
    mensajeVacio: 'Sin tarifas cargadas para este proveedor',
    onChange:     (vals) => { ms.contenedor.dataset.selected = JSON.stringify(vals); }
  });
  ms.contenedor.id             = msId;
  ms.contenedor.dataset.selected = '[]';
  msRefs[msId] = ms;
  td.appendChild(ms.contenedor);

  // Express Linea / Autotransportes Andesmar S.A. siempre van con la misma
  // etiqueta de ingreso — se preselecciona sola (ver componentes.js).
  const rutaActual = filaRefs[idx]?.ruta?.getValue() || '';
  const forzada = buscarEtiquetaIngresoForzada(proveedorNombre, rutaActual, items.map(i => i.nombre));
  if (forzada) ms.setSeleccion([forzada]);
}

// ── Proveedor change → ingreso + rutas (Mejoras 7+8) ──

function onProveedorChange(idx, prov) {
  actualizarEtiquetasIngreso(idx, prov);
  const refs = filaRefs[idx];
  if (refs && refs.ruta) refs.ruta.setOpciones(getRutasOpciones(prov));
}

// Ruta cambiada → si el proveedor de la fila tiene etiqueta de ingreso
// forzada (ver componentes.js), re-evalúa cuál corresponde (ej. variante
// "TRF") con la ruta ya elegida. Para el resto de los proveedores no toca
// nada — se preserva la selección manual como hasta ahora.
// También completa "Unidad 2" con el KM de la Ruta Maestra elegida — ese
// campo quedó readonly (pedido de Pau 15/12/2026): nadie lo carga a mano,
// siempre sale de la ruta.
function onRutaChange(idx) {
  const refs = filaRefs[idx];
  if (!refs) return;

  const tr = document.querySelector(`#tripsTbody tr[data-idx="${idx}"]`);
  const inputUni2 = tr?.querySelector('.f-uni2');
  if (inputUni2) {
    const km = (refs.ruta?.getExtra()?.kmOrigenDestino || '').split(',')[0] || '';
    inputUni2.value = km;
  }

  if (!refs.prov) return;
  const prov = refs.prov.getValue();
  if (esProveedorConEtiquetaIngresoForzada(prov)) actualizarEtiquetasIngreso(idx, prov);
}

// ── Validación (Mejoras 5+18) ──

function validarFilas() {
  let ok = true;
  document.querySelectorAll('#tripsTbody tr').forEach(tr => {
    const idx  = Number(tr.dataset.idx);
    const refs = filaRefs[idx] || {};

    const altEl = tr.querySelector('.f-alt');
    toggleError(altEl, !altEl?.value?.trim()) && (ok = false);

    const uni1 = tr.querySelector('.f-uni1');
    toggleError(uni1, !uni1?.value || parseInt(uni1.value, 10) < 1) && (ok = false);

    toggleError(refs.dir?.input,  !refs.dir?.getValue())  && (ok = false);
    toggleError(refs.veh?.input,  !refs.veh?.getValue())  && (ok = false);
    toggleError(refs.prov?.input, !refs.prov?.getValue()) && (ok = false);
    toggleError(refs.ruta?.input, !refs.ruta?.getValue()) && (ok = false);
    toggleError(refs.cond?.input, !refs.cond?.getValue()) && (ok = false);

    const msC = document.getElementById(`ms-costo-${idx}`);
    const costoSel = msC ? JSON.parse(msC.dataset.selected || '[]') : [];
    const triggerC = msC?.querySelector('.ms-trigger');
    if (triggerC) { triggerC.classList.toggle('error', !costoSel.length); if (!costoSel.length) ok = false; }

    const msI = document.getElementById(`ms-ingreso-${idx}`);
    const ingresoSel = msI ? JSON.parse(msI.dataset.selected || '[]') : [];
    const triggerI = msI?.querySelector('.ms-trigger');
    if (triggerI) { triggerI.classList.toggle('error', !ingresoSel.length); if (!ingresoSel.length) ok = false; }
  });
  if (marcarPatentesDuplicadas()) ok = false;
  return ok;
}

function toggleError(el, hasError) {
  if (!el) return hasError;
  el.classList.toggle('error', hasError);
  return hasError;
}

// ── Recolectar datos ──

function recolectarViajes() {
  const viajes = [];
  document.querySelectorAll('#tripsTbody tr').forEach(tr => {
    const idx   = Number(tr.dataset.idx);
    const refs  = filaRefs[idx] || {};
    const msC   = document.getElementById(`ms-costo-${idx}`);
    const msI   = document.getElementById(`ms-ingreso-${idx}`);
    const cExtra  = refs.cond?.getExtra()  || {};
    const c2Extra = refs.cond2?.getExtra() || {};
    viajes.push({
      codigoDespacho: tr.querySelector('.f-despacho')?.value || '',
      codigoAlternativo:      tr.querySelector('.f-alt')?.value  || '',
      unidades1:              tr.querySelector('.f-uni1')?.value  || '',
      unidades2:              tr.querySelector('.f-uni2')?.value  || '',
      unidades3:              tr.querySelector('.f-uni3')?.value  || '',
      codigoDireccion:        refs.dir?.getValue()                || '',
      vehiculo:               refs.veh?.getValue()                || '',
      arrastre:               refs.arr?.getValue()                || '',
      empleador:              getEmpleadorDeFila(idx),
      etiquetasCosto:         msC ? JSON.parse(msC.dataset.selected || '[]') : [],
      proveedor:              refs.prov?.getValue()               || '',
      etiquetasIngreso:       msI ? JSON.parse(msI.dataset.selected || '[]') : [],
      rutaMaestra:            refs.ruta?.getValue()               || '',
      rutaKmOrigenDestino:    refs.ruta?.getExtra()?.kmOrigenDestino || '',
      conductorEmail:         cExtra.email                        || '',
      conductorNombre:        cExtra.nombre                       || '',
      segundoConductorNombre: c2Extra.nombre                      || '',
      descripcionViaje:       tr.querySelector('.f-desc')?.value  || ''
    });
  });
  return viajes;
}

// ── Cargar viajes ──

function cargarViajes() {
  if (!validarFilas()) {
    const errEl = document.getElementById('validacionError');
    errEl.textContent = getPatentesRepetidas().size > 0
      ? 'Hay un mismo vehículo/patente asignado a más de una fila (marcadas en rojo). Cada vehículo solo puede usarse una vez por plan.'
      : 'Completá los campos obligatorios marcados en rojo (*).';
    errEl.style.display = 'block';
    document.querySelector('#tripsTbody .error')?.closest('tr')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  document.getElementById('validacionError').style.display = 'none';
  const viajes = recolectarViajes();
  document.getElementById('resNViajes').textContent    = viajes.length;
  document.getElementById('resNombrePlan').textContent = planCreado.nombre;
  document.getElementById('resFecha').textContent      = planCreado.fecha;
  document.getElementById('resEsquema').textContent    = planCreado.schemaCode;
  document.getElementById('resFechaMax').textContent   = planCreado.fechaMaxEntrega;
  window._viajesParaCargar = viajes;
  document.getElementById('modalConfirm').classList.add('active');
}

function cerrarConfirm() {
  document.getElementById('modalConfirm').classList.remove('active');
}

async function confirmarCarga() {
  cerrarConfirm();
  const overlay = document.getElementById('loadingOverlay');
  overlay.classList.add('active');
  try {
    await ejecutarCarga(window._viajesParaCargar);
  } catch (e) {
    overlay.classList.remove('active');
    alert('Error al cargar viajes: ' + e.message);
  }
}

// ── Ejecutar carga — crea plan en Driv.in y luego planilla en Drive ──

async function ejecutarCarga(viajes) {
  const overlay = document.getElementById('loadingOverlay');
  const resPlan = await gasCall('crearPlanDrivin', {
    planDatos: { description: planCreado.nombre, date: planCreado.fecha, schema_code: planCreado.schemaCode }
  });
  if (!resPlan.ok) throw new Error(resPlan.error || 'Error al crear plan en Driv.in');
  planCreado.id = resPlan.response?.id || '';
  const res = await gasCall('crearPlanillaViajes', { viajes, planDatos: planCreado });
  overlay.classList.remove('active');
  if (!res.ok) throw new Error(res.error || 'Error al crear planilla en Drive');
  const urlPlanilla = res.fileUrl || (res.fileId ? 'https://docs.google.com/spreadsheets/d/' + res.fileId + '/edit' : '');
  if (!urlPlanilla) {
    alert('Los viajes se cargaron, pero no se pudo obtener el link de la planilla. Buscala en Drive como "Troncales_' + planCreado.nombre + '_' + planCreado.fecha + '".');
  }
  document.getElementById('successFileUrl').href = urlPlanilla || '#';
  document.getElementById('paso2').classList.remove('active');
  document.getElementById('pasoExito').style.display = 'block';
  renderSteps(3);
}

// ── Nuevo plan ──

function nuevoPlan() {
  planCreado = null;
  codigoDespacho = '';
  for (const k in filaRefs) delete filaRefs[k];
  document.getElementById('tripsTbody').innerHTML          = '';
  document.getElementById('tablaSection').style.display    = 'none';
  document.getElementById('btnCargarViajes').style.display = 'none';
  document.getElementById('pasoExito').style.display       = 'none';
  document.getElementById('formPlan').reset();
  document.getElementById('errorPlan').textContent         = '';
  transicionarPaso(1);
}

// ── Navegación ──

function transicionarPaso(paso) {
  document.querySelectorAll('.paso').forEach(p => p.classList.remove('active'));
  if (paso === 1) {
    document.getElementById('paso1').classList.add('active');
  } else if (paso === 2) {
    document.getElementById('paso2').classList.add('active');
    document.getElementById('resumenNombrePlan').textContent = planCreado.nombre;
    document.getElementById('resumenFecha').textContent      = planCreado.fecha;
    document.getElementById('resumenEsquema').textContent    = planCreado.schemaCode;
  }
  renderSteps(paso);
}

function renderSteps(activo) {
  document.querySelectorAll('.step').forEach((s, i) => {
    s.classList.remove('active', 'done');
    if      (i + 1 < activo)  s.classList.add('done');
    else if (i + 1 === activo) s.classList.add('active');
  });
}

// ── Sidebar ──

function abrirSidebar() {
  document.getElementById('sidebarOverlay').classList.add('open');
  document.getElementById('sidebarNavPanel').classList.add('open');
}
function cerrarSidebar() {
  document.getElementById('sidebarOverlay').classList.remove('open');
  document.getElementById('sidebarNavPanel').classList.remove('open');
}
function toggleSidebarSync() {
  const panel = document.getElementById('sbSyncPanel');
  const arrow = document.getElementById('sbSyncArrow');
  const isOpen = panel.style.display !== 'none';
  panel.style.display = isOpen ? 'none' : 'block';
  if (arrow) arrow.textContent = isOpen ? '▼' : '▲';
}
function toggleSyncPanel() {
  const panel = document.getElementById('syncPanelContent');
  const arrow = document.getElementById('syncToggleArrow');
  panel.classList.toggle('open');
  if (arrow) arrow.textContent = panel.classList.contains('open') ? '▲' : '▼';
}
function toggleSyncPanel2() {
  const panel = document.getElementById('syncPanelContent2');
  const arrow = document.getElementById('syncToggleArrow2');
  panel.classList.toggle('open');
  if (arrow) arrow.textContent = panel.classList.contains('open') ? '▲' : '▼';
}

// ── Sync + refrescar (Mejoras 6/14/19) ──

async function syncViajesDatos(accion, badgeId, btnId) {
  const btn   = document.getElementById(btnId);
  const badge = document.getElementById(badgeId);
  if (!btn) return;
  setLoading(btn, true);
  if (badge) badge.textContent = '';
  try {
    const res = await gasCall(accion);
    if (res.ok) {
      if (badge) badge.textContent = '✓ ' + (res.count || '');
      localStorage.removeItem(CACHE_KEY);
      const nuevosDatos = await gasCallDatosMaestros();
      if (nuevosDatos.ok !== false) {
        window.DATOS = nuevosDatos;
        guardarEnCache(nuevosDatos);
        refrescarFilasExistentes();
        mostrarToast('Datos actualizados — los desplegables ahora tienen información nueva');
      }
    } else {
      if (badge) badge.textContent = '✗';
      mostrarToast('Error: ' + (res.error || 'No se pudo sincronizar'));
    }
  } catch(e) {
    if (badge) badge.textContent = '✗';
    mostrarToast('Error de conexión');
  } finally {
    setLoading(btn, false);
  }
}

// Mejora 19: refrescar opciones de dropdowns y etiquetas preservando selección
function refrescarFilasExistentes() {
  document.querySelectorAll('#tripsTbody tr').forEach(tr => {
    const idx  = Number(tr.dataset.idx);
    const refs = filaRefs[idx];
    if (!refs) return;

    const msC = document.getElementById(`ms-costo-${idx}`);
    const msI = document.getElementById(`ms-ingreso-${idx}`);
    const prevCosto   = msC ? JSON.parse(msC.dataset.selected || '[]') : [];
    const prevIngreso = msI ? JSON.parse(msI.dataset.selected || '[]') : [];

    if (refs.dir) refs.dir.setOpciones((window.DATOS.direcciones || []).map(d => ({
      value: d.code, labelCorto: d.code,
      label: '[' + d.code + '] — ' + (d.name || '') + ' | ' + (d.address1 || '') + ', ' + (d.city || '')
    })));

    if (refs.veh) refs.veh.setOpciones((window.DATOS.flota || [])
      .filter(v => v.is_active === true || String(v.is_active).toLowerCase() === 'true')
      .map(v => ({
        value: v.code, labelCorto: v.code,
        label: v.code + (v.description ? ' — ' + v.description : '') + ' | ' + (v.employer_name || 'Sin empleador')
      })));

    if (refs.arr) refs.arr.setOpciones((window.DATOS.arrastres || []).map(a => {
      const vals = Object.values(a);
      const v = String(vals[0] || '');
      return { value: v, label: v + (vals[1] ? ' — ' + vals[1] : '') };
    }));

    if (refs.prov) refs.prov.setOpciones((window.DATOS.socios || [])
      .filter(s => String(s.type || '').toLowerCase() === 'supplier')
      .map(s => ({ value: s.name || '', label: s.name || '' })));

    if (refs.ruta) refs.ruta.setOpciones(getRutasOpciones(refs.prov ? refs.prov.getValue() : ''));

    const tripOpcionesFila = mapTripulantesAOpciones(getConductoresDelEmpleador(getEmpleadorDeFila(idx)));
    if (refs.cond)  refs.cond.setOpciones(tripOpcionesFila);
    if (refs.cond2) refs.cond2.setOpciones(tripOpcionesFila);

    const vCode   = refs.veh?.getValue();
    const pNombre = refs.prov?.getValue();

    if (vCode) {
      actualizarEtiquetasCosto(idx, vCode);
      _restaurarMultiSelect(`ms-costo-${idx}`, prevCosto);
    }
    if (pNombre) {
      actualizarEtiquetasIngreso(idx, pNombre);
      _restaurarMultiSelect(`ms-ingreso-${idx}`, prevIngreso);
    }
  });
}

function _restaurarMultiSelect(msId, prevSelected) {
  if (!prevSelected.length) return;
  const ms = msRefs[msId];
  if (ms) ms.setSeleccion(prevSelected);
}

// ── Toast ──

function mostrarToast(msg) {
  const toast = document.getElementById('toastNotif');
  if (!toast) return;
  toast.textContent = msg;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 3000);
}

// ── Cambiar contraseña ──

function abrirCambiarPassModal() {
  cerrarSidebar();
  document.getElementById('formCambiarPass').reset();
  document.getElementById('cpMsg').textContent = '';
  document.getElementById('cpMsg').className   = '';
  document.getElementById('modalCambiarPass').classList.add('active');
}
function cerrarCambiarPassModal() {
  document.getElementById('modalCambiarPass').classList.remove('active');
}
async function submitCambiarPass(e) {
  e.preventDefault();
  const actual   = document.getElementById('cpActual').value;
  const nuevo    = document.getElementById('cpNuevo').value;
  const confirma = document.getElementById('cpConfirma').value;
  const btn      = document.getElementById('btnCambiarPassViajes');
  const msgEl    = document.getElementById('cpMsg');
  msgEl.textContent = ''; msgEl.className = '';
  if (nuevo !== confirma) { msgEl.textContent = 'Las contraseñas nuevas no coinciden.'; msgEl.className = 'error-msg'; return; }
  setLoading(btn, true);
  try {
    const res = await gasCall('changePassword', { passwordActual: actual, passwordNuevo: nuevo });
    if (res.ok) { cerrarCambiarPassModal(); mostrarToast('Contraseña actualizada correctamente'); }
    else { msgEl.textContent = res.error || 'No se pudo cambiar la contraseña.'; msgEl.className = 'error-msg'; }
  } catch(err) {
    msgEl.textContent = 'Error de conexión.'; msgEl.className = 'error-msg';
  } finally {
    setLoading(btn, false);
  }
}

// Cerrar dropdowns al hacer scroll
document.addEventListener('scroll', function() {
  document.querySelectorAll('.dropdown-list.open').forEach(el => el.classList.remove('open'));
  document.querySelectorAll('.multi-dropdown.open').forEach(el => el.classList.remove('open'));
}, { capture: true, passive: true });
