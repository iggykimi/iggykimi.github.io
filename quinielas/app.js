// Panel en vivo de La Quiniela: lee data/data.json (estado oficial del repo)
// y completa la jornada en juego con marcadores de ESPN desde el navegador.

import {
  aciertosLinea, buscaEvento, diasAConsultar, estadoBoleto, estadoPartido,
  plenoVivo, tiempoRestante,
} from './live.js';

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard';
const COLUMNAS = ['A', 'B', 'C', 'D'];
const SIGNOS = ['1', 'X', '2'];
// Nombre en pantalla de cada estrategia jugada (el identificador es del diario).
const ESTRATEGIAS = {
  bayes_kelly14_hs: 'Cuatro columnas coordinadas (actual)',
  bayes_kelly15: 'Cuatro columnas coordinadas (versión anterior)',
  '3mas1_bote': 'Tres para cobrar y una sorpresa, con bote',
  '3mas1': 'Tres para cobrar y una sorpresa',
  max_p_cash: 'Máxima probabilidad de cobrar',
  coverage11: 'Cobertura de 11 aciertos',
  exact14: 'Favoritos y sus variaciones',
  legado_s4: 'Método inicial de agosto',
};
const PAQUETES = {
  jugada: 'Lo que se jugó',
  actual: 'Cuatro columnas coordinadas (la de ahora)',
  favoritos: 'Favoritos y sus variaciones',
  max_cobro: 'Máxima probabilidad de cobrar',
  '3mas1': 'Tres para cobrar y una sorpresa',
};
const CAUSAS = {
  cobrada: { signo: '€', corto: 'Cobró', texto: 'Se cobró.' },
  premio: { signo: '0', corto: '10 aciertos sin premio', texto: 'Hubo 10 aciertos, pero esa categoría no repartió premio: acertó demasiada gente.' },
  columnas: { signo: '≠', corto: 'Otra combinación cobraba', texto: 'Con los mismos pronósticos, otra forma de elegir las columnas sí habría cobrado.' },
  resultados: { signo: '–', corto: 'No cobraba ninguna', texto: 'Ninguna de las combinaciones comparadas habría cobrado.' },
};
const ESTADOS_REC = {
  actuar: { titulo: 'Actuar', texto: 'Hay algo que hacer ya.' },
  vigilar: { titulo: 'Vigilar', texto: 'No hay que cambiar nada, pero conviene mirarlo.' },
  'aún no se sabe': { titulo: 'Aún no se sabe', texto: 'Los datos no permiten decidirlo todavía.' },
};
const DINERO = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
const DIA = new Intl.DateTimeFormat('es-ES', {
  timeZone: 'Europe/Madrid', weekday: 'short', day: 'numeric', month: 'short',
});
const FECHA_CORTA = new Intl.DateTimeFormat('es-ES', {
  timeZone: 'Europe/Madrid', day: 'numeric', month: 'short',
});
const DIA_LARGO = new Intl.DateTimeFormat('es-ES', {
  timeZone: 'Europe/Madrid', weekday: 'long', day: 'numeric', month: 'long',
});
const HORA = new Intl.DateTimeFormat('es-ES', {
  timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit',
});
const RELOJ = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' });
const MS_VIVO = 30 * 1000;
const MS_PROXIMO = 2 * 60 * 1000;
const MS_DATOS = 10 * 60 * 1000;
const COBRO_MINIMO = 10; // aciertos a partir de los que puede haber premio

let datos = null;
let eventos = new Map();
let consulta = null;      // {objetivos: Set, ultimo: Date, error}
let abiertas = new Set(); // jornadas desplegadas del histórico
let filtroEstrategia = ''; // '' = todas
let sinContaminadas = false; // análisis sin las jornadas con cuotas no válidas
let colActiva = null;     // null = todas | 0..3 = columna A..D resaltada
let ultimoAnuncio = '';
let ultimaCarga = 0;
let temporizador = null;
let ocupado = false;

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const jornadaDe = (n) => (
  n === datos?.proximo?.jornada
    ? datos.proximo
    : datos?.jornadas.find((j) => j.jornada === n) ?? null
);
const porcentaje = (x) => `${(x * 100).toFixed(1).replace('.', ',')} %`;
const nombreEstrategia = (id) => ESTRATEGIAS[id] ?? (id ? String(id) : 'Sin registrar');
const numero = (x, d = 0) => Number(x).toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: 'always' });
const pct = (x) => `${numero(x * 100)} %`;

function fechaCorta(iso) {
  if (!iso) return '';
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? String(iso) : FECHA_CORTA.format(d);
}

function anunciar(texto) {
  const nodo = $('#estado-vivo');
  if (!nodo) return;
  let msg = String(texto ?? '');
  if (msg && msg === ultimoAnuncio) msg += '\u00A0';
  ultimoAnuncio = msg;
  nodo.textContent = msg;
}

function quitarEsqueleto(el) {
  if (!el) return;
  el.removeAttribute?.('aria-busy');
  el.classList?.remove('skeleton');
}

// ------------------------------------------------------------------ datos ---

async function cargarDatos() {
  const resp = await fetch(`data/data.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const prevEnJuego = datos?.en_juego ?? null;
  const prevGenerado = datos?.generado_en ?? null;
  datos = await resp.json();
  if (datos.en_juego !== prevEnJuego) colActiva = null;
  ultimaCarga = Date.now();
  $('#error').hidden = true;
  $('#temporada').textContent = datos.temporada ?? '';
  const gen = new Date(datos.generado_en);
  $('#generado').textContent = `Datos actualizados el ${DIA_LARGO.format(gen)} a las ${HORA.format(gen)}.`;
  renderAhora();
  renderEnJuego();
  // Sin datos nuevos no se repinta: cerraría lo que se está leyendo.
  if (datos.generado_en !== prevGenerado) {
    renderAnalisis();
    renderHistorico();
  }
}

async function fetchESPN(dia) {
  const resp = await fetch(`${ESPN}?dates=${dia}&limit=1000`);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const json = await resp.json();
  return json.events ?? [];
}

function estadosDe(j) {
  const todos = [...eventos.values()];
  return j.partidos.map((p) => estadoPartido(eventoDe(p, todos)));
}

function eventoDe(p, todos) {
  if (p.espn_id && eventos.has(p.espn_id)) return eventos.get(p.espn_id);
  return buscaEvento(p, todos);
}

// Solo se sigue la jornada jugada, y solo cuando ya no se puede apostar.
function objetivos() {
  const j = jornadaDe(datos.en_juego);
  return j && !j.resuelto && estadoBoleto(datos).fase !== 'listo' ? [j.jornada] : [];
}

async function sondear({ manual = false } = {}) {
  if (!datos || ocupado) return;
  const nums = objetivos();
  if (!nums.length) {
    consulta = null;
    renderAhora();
    renderEnJuego();
    return;
  }
  ocupado = true;
  const dias = new Set();
  for (const n of nums) diasAConsultar(jornadaDe(n), estadosDe(jornadaDe(n))).forEach((d) => dias.add(d));
  let error = null;
  try {
    eventos = new Map(
      (await Promise.all([...dias].map(fetchESPN))).flat().map((ev) => [String(ev.id), ev]),
    );
  } catch (exc) {
    error = exc.message || String(exc);
  }
  consulta = { objetivos: new Set(nums), ultimo: new Date(), error };
  ocupado = false;
  renderAhora();
  renderEnJuego();
  if (manual) anunciar(error ? 'ESPN no responde' : 'Marcadores actualizados');
}

function espera() {
  const { cierre } = estadoBoleto(datos);
  const cerca = (t) => t > Date.now() && t - Date.now() < 3 * 3600 * 1000;
  let proximo = Boolean(cierre) && cerca(cierre.getTime()); // cuenta atrás al día
  if (consulta && !consulta.error) {
    for (const n of consulta.objetivos) {
      const j = jornadaDe(n);
      const estados = estadosDe(j);
      if (estados.some((e) => e.fase === 'en' || e.fase === 'descanso')) return MS_VIVO;
      proximo ||= estados.some((e, i) => e.fase === 'programado' && j.partidos[i].fecha
        && cerca(new Date(j.partidos[i].fecha).getTime()));
    }
  }
  return proximo ? MS_PROXIMO : MS_DATOS;
}

async function ciclo() {
  try {
    if (!datos || Date.now() - ultimaCarga > MS_DATOS) await cargarDatos();
    await sondear();
  } catch (exc) {
    const caja = $('#error');
    caja.hidden = false;
    caja.textContent = `Sin conexión con los datos (${exc.message || exc}). Reintento en 1 min.`;
  }
  clearTimeout(temporizador);
  temporizador = setTimeout(ciclo, $('#error').hidden ? espera() : 60 * 1000);
}

// ------------------------------------------------------------------- vista ---

// ---- Boleto: qué jugar, cuándo cierra y si está listo ---

function textoCierre(cierre) {
  return `${DIA_LARGO.format(cierre).replace(',', '')} a las ${HORA.format(cierre)}`;
}

const avisoCuotas = (p) => (p.cuotas_validas === false ? '<small class="cuota-mala">cuotas no válidas</small>' : '');

/** Una frase sobre los datos del boleto: es lo que hay que mirar antes de jugar. */
function revisionCuotas(j) {
  const catorce = j.partidos.filter((p) => p.pos <= 14);
  const malas = catorce.filter((p) => p.cuotas_validas === false).length;
  const sin = catorce.filter((p) => p.cuotas_validas === null || p.cuotas_validas === undefined).length;
  if (malas) return `<p class="negativo"><b>Revisa antes de jugar: ${malas} ${malas === 1 ? 'partido tiene' : 'partidos tienen'} cuotas no válidas.</b></p>`;
  return `<p>Cuotas revisadas: ${14 - sin} de 14 partidos con cuotas válidas${sin ? ` y ${sin} sin cuotas, estimados por resultados anteriores` : ''}.</p>`;
}

function resguardo(j) {
  const lineas = j.lineas ?? [];
  const conBoleto = lineas.length === COLUMNAS.length;
  const catorce = j.partidos.filter((p) => p.pos <= 14);
  const p15 = j.partidos.find((p) => p.pos === 15);
  const cabeza = conBoleto ? COLUMNAS.map((c) => `<th scope="col">${c}</th>`).join('') : '';
  const filas = catorce.map((p) => {
    const signos = lineas.map((l) => l[p.pos - 1]);
    const celdasFila = conBoleto
      ? signos.map((s) => `<td class="${s === signos[0] ? '' : 'cambia'}">${esc(s)}</td>`).join('')
      : '';
    return `<tr><th scope="row"><span class="num">${p.pos}</span> ${esc(p.local)} – ${esc(p.visitante)}${avisoCuotas(p)}</th>${celdasFila}</tr>`;
  }).join('');
  const filaPleno = p15
    ? `<tr class="res-pleno"><th scope="row"><span class="num">15</span> ${esc(p15.local)} – ${esc(p15.visitante)}</th>${conBoleto ? `<td colspan="4">${esc(j.pleno ?? '')}</td>` : ''}</tr>`
    : '';
  return `<div class="resguardo"><table>
    <caption>Jornada ${j.jornada}${conBoleto ? ': cuatro columnas y Pleno al 15' : ': los 15 partidos'}</caption>
    <thead><tr><th scope="col">Partido</th>${cabeza}</tr></thead>
    <tbody>${filas}${filaPleno}</tbody></table></div>`;
}

function renderAhora() {
  const el = $('#ahora');
  quitarEsqueleto(el);
  const { fase, jornada: j, cierre, disponible } = estadoBoleto(datos);
  const previo = $('#ver-partidos');
  // En pantallas anchas hay sitio de sobra: la lista empieza abierta.
  const abierto = previo ? Boolean(previo.open) : Boolean(globalThis.matchMedia?.('(min-width: 820px)').matches);
  const coste = DINERO.format(datos.coste_jornada_eur);
  let titulo;
  let cuerpo;
  let estado = '';
  if (fase === 'listo') {
    titulo = `Juega la jornada ${j.jornada} antes del ${esc(textoCierre(cierre))}`;
    estado = '<span class="estado-boleto listo">Boleto listo</span>';
    cuerpo = `<p>Quedan ${tiempoRestante(cierre - Date.now())}. Son 4 columnas sencillas, ${coste}${j.p_cobro ? `, con una probabilidad de cobrar algo del ${pct(j.p_cobro)}` : ''}.</p>
      ${revisionCuotas(j)}
      <button type="button" class="btn-principal" data-accion="copiar">Copiar columnas</button>
      <p class="nota">Las casillas sombreadas son las que cambian respecto a la columna A.</p>`;
  } else if (fase === 'sin_jornada') {
    titulo = 'No hay ninguna jornada abierta';
    cuerpo = '<p>SELAE aún no ha publicado la siguiente. Aparecerá aquí en cuanto lo haga.</p>';
  } else {
    const cuando = cierre ? esc(textoCierre(cierre)) : 'en una fecha por confirmar';
    titulo = fase === 'sin_boleto'
      ? `La jornada ${j.jornada} cerró sin boleto`
      : `La jornada ${j.jornada} cierra ${cierre ? 'el ' : ''}${cuando}`;
    estado = fase === 'sin_boleto'
      ? '<span class="estado-boleto falta">Sin boleto</span>'
      : '<span class="estado-boleto">Boleto sin calcular todavía</span>';
    const razon = {
      pendiente: disponible
        ? `Quedan ${tiempoRestante(cierre - Date.now())}. No juegues aún: el boleto se calcula a partir del ${esc(textoCierre(disponible))}, con las cuotas más recientes, y llega en la primera actualización de después (hay una cada 6 horas).`
        : 'El boleto se calcula pocas horas antes del cierre.',
      inminente: `Quedan ${tiempoRestante(cierre - Date.now())}. El boleto sale en la próxima actualización (hay una cada 6 horas). Si a menos de 2 horas del cierre sigue sin aparecer, revisa el último ciclo.`,
      sin_boleto: 'No se congeló ningún boleto antes del cierre. Revisa el último ciclo.',
    }[fase];
    cuerpo = `<p>${razon}</p>`;
  }
  const tabla = !j ? '' : fase === 'listo'
    ? resguardo(j)
    : `<details id="ver-partidos" class="plegable"${abierto ? ' open' : ''}><summary>Ver los 15 partidos</summary>${resguardo(j)}</details>`;
  el.innerHTML = `<div class="ahora-texto">${estado}<h2 id="h-ahora">${titulo}</h2>${cuerpo}</div>${tabla}`;
}

function resultadoDe(p, estado) {
  if (p.oficial) return { signo: p.oficial, marcador: p.marcador, oficial: true };
  if (estado.fase === 'final') {
    return { signo: estado.signo, marcador: estado.goles.join('-'), oficial: false };
  }
  return { signo: null, marcador: null, oficial: false };
}

function celdas(p, lineas, resultado, filtroCol = null) {
  const porSigno = { 1: [], X: [], 2: [] };
  lineas.forEach((l, k) => {
    if (filtroCol !== null && k !== filtroCol) return;
    const c = l[p.pos - 1];
    if (c && porSigno[c]) porSigno[c].push(COLUMNAS[k]);
  });
  return SIGNOS.map((s) => {
    const jugada = porSigno[s].length > 0;
    const clases = ['casilla'];
    if (jugada) clases.push('jugada');
    if (resultado === s) clases.push('resultado');
    if (resultado && jugada && resultado !== s) clases.push('fallada');
    if (resultado === s && jugada) clases.push('acierto');
    if (filtroCol !== null && !jugada && resultado !== s) clases.push('tenue');
    return `<span class="${clases.join(' ')}"><b>${s}</b>${jugada ? `<em>${porSigno[s].join('')}</em>` : ''}</span>`;
  }).join('');
}

function marcadorDe(p, estado, res) {
  if (res.signo !== null) {
    return `<span class="marcador final"><b>${esc(res.marcador ?? '')}</b><small>${res.oficial ? 'Oficial' : 'Final'}</small></span>`;
  }
  if (estado.fase === 'en') {
    return `<span class="marcador vivo"><b>${estado.goles.join('-')}</b><small>${esc(estado.minuto)}</small></span>`;
  }
  if (estado.fase === 'descanso') {
    return `<span class="marcador vivo"><b>${estado.goles.join('-')}</b><small>Descanso</small></span>`;
  }
  if (estado.fase === 'prorroga' || estado.fase === 'final_prorroga') {
    return `<span class="marcador"><b>${estado.goles.join('-')}</b><small>Prórroga</small></span>`;
  }
  if (estado.fase === 'aplazado') return '<span class="marcador"><small>Aplazado</small></span>';
  if (p.fecha) {
    const f = new Date(p.fecha);
    return `<span class="marcador previsto"><b>${HORA.format(f)}</b><small>${DIA.format(f)}</small></span>`;
  }
  return '<span class="marcador"><small>Pendiente</small></span>';
}

function plenoResultado(j, estado) {
  if (j.pleno_marcador_oficial || (j.resuelto && typeof j.pleno_acierto === 'boolean')) {
    return {
      acierto: j.pleno_acierto,
      marcador: j.pleno_marcador_oficial ?? null,
      oficial: true,
      final: true,
    };
  }
  if (estado.fase === 'final') {
    return {
      acierto: plenoVivo(j.pleno, estado.goles),
      marcador: estado.goles.join('-'),
      oficial: false,
      final: true,
    };
  }
  return { acierto: null, marcador: null, oficial: false, final: false };
}

function filaPartido(p, j, estado, { filtroCol = null } = {}) {
  const res = resultadoDe(p, estado);
  const esPleno = p.pos === 15 && j.n_signos === 14 && Boolean(j.pleno);
  const clases = ['fila'];
  if (estado.fase === 'en' || estado.fase === 'descanso') clases.push('en-juego');
  if (res.signo !== null) clases.push('decidido');
  if (esPleno) clases.push('pleno');

  let derecha = '';
  let estadoTexto = res.signo !== null
    ? `Resultado ${res.signo}, marcador ${res.marcador}.`
    : 'Pendiente.';

  if (esPleno) {
    const pr = plenoResultado(j, estado);
    const pClases = ['pleno-celda'];
    if (pr.acierto === true) pClases.push('acierto');
    else if (pr.acierto === false) pClases.push('fallada');
    const etiquetaEstado = pr.acierto === true
      ? (pr.oficial ? 'acertado' : 'acertado provisional')
      : pr.acierto === false
        ? (pr.oficial ? 'fallado' : 'fallado provisional')
        : 'pendiente';
    estadoTexto = `Pleno ${j.pleno}, ${etiquetaEstado}.`;
    derecha = `<span class="${pClases.join(' ')}">${esc(j.pleno)}</span>`;
  } else {
    derecha = `<span class="casillas">${celdas(p, j.lineas ?? [], res.signo, filtroCol)}</span>`;
  }

  return `<div class="${clases.join(' ')}" role="group" aria-label="${esc(`${p.pos}. ${p.local} contra ${p.visitante}. ${estadoTexto}`)}">
    <span class="pos">${esPleno ? 'P15' : p.pos}</span>
    <span class="equipos"><b>${esc(p.local)}</b><b>${esc(p.visitante)}</b></span>
    ${marcadorDe(p, estado, res)}${derecha}</div>`;
}

function resumenLineas(j, estados) {
  const signos = [];
  j.partidos.forEach((p, i) => {
    if (p.pos <= j.n_signos) signos[p.pos - 1] = resultadoDe(p, estados[i]).signo;
  });
  const decididos = signos.filter((s) => s !== null && s !== undefined).length;
  const columnas = j.lineas.map((l, k) => {
    const a = aciertosLinea(l, signos);
    const clases = ['columna'];
    if (colActiva === k) clases.push('activa');
    if (a.aciertos >= COBRO_MINIMO) clases.push('en-premios');
    else if (a.maximo < COBRO_MINIMO) clases.push('sin-opcion');
    const avance = Math.min(100, Math.round((a.aciertos / COBRO_MINIMO) * 100));
    const estadoCol = a.aciertos >= COBRO_MINIMO ? 'con opción a premio' : a.maximo < COBRO_MINIMO ? 'sin opción' : `hasta ${a.maximo}`;
    return `<button type="button" class="${clases.join(' ')}" data-col="${k}" aria-pressed="${colActiva === k}">
      <span class="etiqueta">Columna ${COLUMNAS[k]}</span>
      <span class="columna-num"><b>${a.aciertos}</b><small>${estadoCol}</small></span>
      <span class="barra-col" aria-hidden="true"><i style="width:${avance}%"></i></span>
    </button>`;
  }).join('');

  const pCobro = j.p_cobro !== null && j.p_cobro !== undefined
    ? `<span>Probabilidad de cobrar al jugarlo: <b>${porcentaje(j.p_cobro)}</b></span>`
    : '';
  const filtroNota = colActiva !== null
    ? `<span>Viendo la columna <b>${COLUMNAS[colActiva]}</b></span>`
    : '';
  return `<div class="resumen">
    <div class="columnas">${columnas}</div>
    <div class="meta-bar">
      <div class="meta-datos">
        <span><b>${decididos}/${j.n_signos}</b> decididos</span>
        ${pCobro}${filtroNota}
      </div>
      <button type="button" class="btn-accion" data-accion="copiar">Copiar columnas</button>
    </div>
  </div>`;
}

function fuenteDe(j) {
  if (!consulta || !consulta.objetivos.has(j.jornada)) return 'Sin marcador en directo';
  if (consulta.error) return 'ESPN no responde';
  return `ESPN, ${RELOJ.format(consulta.ultimo)}`;
}

function renderEnJuego() {
  const caja = $('#en-juego');
  const j = datos.en_juego === null ? null : jornadaDe(datos.en_juego);
  // Antes del cierre no hay nada en juego: el boleto ya se ve arriba.
  const oculto = !j || estadoBoleto(datos).fase === 'listo';
  $('#ir-en-juego').hidden = oculto;
  caja.hidden = oculto;
  if (oculto) {
    caja.innerHTML = '';
    return;
  }
  const estados = estadosDe(j);
  const hayVivo = estados.some((e) => e.fase === 'en' || e.fase === 'descanso');
  const decididos = j.partidos.reduce(
    (acc, p, i) => acc + (p.pos <= j.n_signos && resultadoDe(p, estados[i]).signo !== null ? 1 : 0),
    0,
  );
  const estadoBadge = hayVivo
    ? '<span class="punto-vivo" aria-hidden="true"></span>En vivo'
    : decididos === j.n_signos
      ? 'Finalizada'
      : 'En juego';
  caja.innerHTML = `
    <header class="cabecera">
      <div class="cabecera-izq">
        <h2 id="h-en-juego">Jornada ${j.jornada}</h2>
        <span class="pill${hayVivo ? ' vivo' : ''}">${estadoBadge}</span>
      </div>
      <div class="cabecera-der">
        <span class="fuente${consulta?.error ? ' error' : ''}">${fuenteDe(j)}</span>
        <button type="button" class="btn-accion" data-accion="refrescar" aria-label="Actualizar marcadores">Actualizar</button>
      </div>
    </header>
    ${resumenLineas(j, estados)}
    <div class="rejilla">${j.partidos.map((p, i) => filaPartido(p, j, estados[i], { filtroCol: colActiva })).join('')}</div>
    <p class="nota">Aciertos provisionales hasta el escrutinio oficial. Hacen falta al menos 10 para optar a premio. Pulsa una columna para verla sola. Estrategia: ${esc(nombreEstrategia(j.estrategia))}.</p>`;
}

// ---- Análisis ---

function recomendacion(r) {
  return `<li><details class="rec">
    <summary><span class="rec-titulo">${esc(r.titulo)}</span><span class="rec-accion">${esc(r.accion)}</span></summary>
    <dl>
      <dt>En qué se basa</dt><dd>${esc(r.evidencia)}</dd>
      <dt>Qué duda queda</dt><dd>${esc(r.incertidumbre)}</dd>
      <dt>Qué lo cambiaría</dt><dd>${esc(r.cambiaria)}</dd>
    </dl></details></li>`;
}

function recomendaciones(lista) {
  return Object.entries(ESTADOS_REC).map(([id, e]) => {
    const suyas = lista.filter((r) => r.estado === id);
    return `<section class="recs" data-estado="${esc(id)}">
      <h4>${e.titulo} <small>${suyas.length}</small></h4>
      <p class="nota">${suyas.length ? e.texto : 'Nada en este grupo con los datos de hoy.'}</p>
      ${suyas.length ? `<ul>${suyas.map(recomendacion).join('')}</ul>` : ''}
    </section>`;
  }).join('');
}

/** Previsto frente a visto por banda: una marca, un punto y su margen. */
function graficoBandas(bandas) {
  const x = (v) => `${(v * 100).toFixed(1)}%`;
  const filas = bandas.map((b) => `<tr>
      <th scope="row">${numero(b.desde * 100)}–${pct(b.hasta)}</th>
      <td class="pista"><span class="eje">
        <i class="margen" style="left:${x(b.ic[0])};width:${x(b.ic[1] - b.ic[0])}"></i>
        <i class="previsto" style="left:${x(b.previsto)}"></i>
        <i class="visto" style="left:${x(b.visto)}"></i></span></td>
      <td>${pct(b.previsto)}</td><td><b>${pct(b.visto)}</b></td><td class="secundaria">${b.n}</td>
    </tr>`).join('');
  return `<table class="grafico bandas">
    <caption>Cada signo que el pronóstico ponía entre un 35 y un 50 % debería salir entre un 35 y un 50 % de las veces. La línea es el margen por azar.</caption>
    <thead><tr><th scope="col">Probabilidad</th><th scope="col"><span class="clave"><i class="previsto"></i>previsto</span> <span class="clave"><i class="visto"></i>visto</span></th>
      <th scope="col">Previsto</th><th scope="col">Visto</th><th scope="col" class="secundaria">Signos</th></tr></thead>
    <tbody>${filas}</tbody></table>`;
}

/** Cuántas jornadas cobradas cabía esperar, con la cifra real marcada. */
function graficoSuerte(s) {
  const fin = Math.max(s.cobradas, s.dist_cobradas.findLastIndex((p) => p >= 0.005));
  const tramo = s.dist_cobradas.slice(0, fin + 1);
  const techo = Math.max(...tramo);
  const barras = tramo.map((p, k) => `<li class="${k === s.cobradas ? 'real' : ''}" title="${k} cobradas: ${pct(p)}">
      <span class="visually-hidden">${k} jornadas cobradas: probabilidad ${pct(p)}${k === s.cobradas ? ' (lo que ha pasado)' : ''}</span>
      <span aria-hidden="true" class="valor">${k === s.cobradas ? 'Real' : ''}</span>
      <i aria-hidden="true" style="height:${((p / techo) * 100).toFixed(1)}%"></i><b aria-hidden="true">${k}</b></li>`).join('');
  return `<figure class="grafico"><figcaption>Probabilidad de cada número de jornadas cobradas, sobre ${s.jornadas}, según los pronósticos.</figcaption>
    <ol class="columnas-prob">${barras}</ol></figure>
    <dl class="hechos">
      <div><dt>Cobrado</dt><dd>${DINERO.format(s.cobrado)}<small>lo normal: de ${DINERO.format(s.cobrado_rango80[0])} a ${DINERO.format(s.cobrado_rango80[1])}</small></dd></div>
      <div><dt>Peor caída del saldo</dt><dd>${DINERO.format(s.caida)}<small>lo normal: ${DINERO.format(s.caida_mediana)}</small></dd></div>
      <div><dt>Racha más larga sin cobrar</dt><dd>${s.racha} jornadas<small>lo normal: ${numero(s.racha_mediana)}</small></dd></div>
    </dl>`;
}

function graficoCausas(atribucion) {
  const cuenta = (c) => atribucion.filter((x) => x.causa === c).length;
  const celdasJ = atribucion.map((x) => `<li><button type="button" class="causa c-${x.causa}" data-ir="${x.jornada}"
      aria-label="Jornada ${x.jornada}: ${esc(CAUSAS[x.causa].corto)}. Ver detalle"><b aria-hidden="true">${CAUSAS[x.causa].signo}</b><small aria-hidden="true">J${x.jornada}</small></button></li>`).join('');
  const leyenda = Object.entries(CAUSAS).map(([id, c]) => `<li><span class="causa c-${id}" aria-hidden="true"><b>${c.signo}</b></span><span><b>${cuenta(id)}</b> ${esc(c.corto)}</span></li>`).join('');
  return `<ol class="tira">${celdasJ}</ol><ul class="leyenda">${leyenda}</ul>
    <p class="nota">Pulsa una jornada para abrir su detalle en el histórico.</p>`;
}

function tablaPaquetes(filas) {
  const orden = [...filas].sort((a, b) => b.cobradas_esperadas - a.cobradas_esperadas);
  return `<table class="datos"><thead><tr><th scope="col">Forma de elegir</th><th scope="col">Cobradas</th>
      <th scope="col">Esperadas</th><th scope="col">Cobrado</th><th scope="col">Jornadas para saberlo</th></tr></thead>
    <tbody>${orden.map((f) => `<tr${f.paquete === 'jugada' ? ' class="propia"' : ''}><th scope="row">${esc(PAQUETES[f.paquete] ?? f.paquete)}</th>
      <td>${f.cobradas}</td><td>${numero(f.cobradas_esperadas, 1)}</td><td>${DINERO.format(f.cobrado)}</td>
      <td>${f.paquete === 'actual' ? 'referencia' : f.jornadas_necesarias === null ? '–' : numero(f.jornadas_necesarias)}</td></tr>`).join('')}</tbody></table>
    <p class="nota">Mismas ${orden[0].jornadas} jornadas, mismos pronósticos y mismos porcentajes del público que había al jugar. «Esperadas» no depende de los resultados. La última columna dice cuántas jornadas harían falta para distinguir cada forma de la actual sin confundirla con el azar.</p>`;
}

function tablaGrupos(filas, titulo) {
  const signo = (v) => `${v > 0 ? '+' : ''}${numero(v, 3)}`;
  return `<table class="datos"><thead><tr><th scope="col">${titulo}</th><th scope="col">Partidos</th>
      <th scope="col">Fallo extra</th><th scope="col">Frente al público</th></tr></thead>
    <tbody>${filas.map((f) => `<tr><th scope="row">${esc(f.grupo)}</th><td>${f.partidos}</td><td>${signo(f.exceso)}</td><td>${signo(f.contra_publico)}</td></tr>`).join('')}</tbody></table>`;
}

function renderBloques() {
  const a = datos.analisis;
  const caja = $('#bloques');
  const b = (sinContaminadas && a.limpio) || a.completo;
  caja.innerHTML = `
    <article class="bloque"><h3>¿Aciertan los pronósticos?</h3><p class="respuesta">${esc(b.respuestas.pronostico)}</p>${graficoBandas(b.bandas)}</article>
    <article class="bloque"><h3>¿Cuánto es suerte?</h3><p class="respuesta">${esc(b.respuestas.suerte)}</p>${graficoSuerte(b.suerte)}</article>
    <article class="bloque ancho"><h3>¿Qué decidió cada jornada?</h3><p class="respuesta">${esc(a.respuestas.causas)}</p>${graficoCausas(a.atribucion)}</article>
    <article class="bloque ancho"><h3>¿Habría ido mejor de otra forma?</h3><p class="respuesta">${esc(b.respuestas.estrategia)}</p>${tablaPaquetes(b.comparaciones)}</article>
    <article class="bloque ancho"><h3>¿Qué partidos salen más caros?</h3><p class="respuesta">${esc(a.respuestas.fuentes)}</p>
      <div class="pareja">${tablaGrupos(a.fuentes.por_fuente, 'Origen de la probabilidad')}${tablaGrupos(a.fuentes.por_competicion, 'Competición')}</div>
      <p class="nota">«Fallo extra» es cuánto peor fue el pronóstico de lo que él mismo esperaba: cerca de 0 es lo normal y negativo es mejor. «Frente al público» compara con los porcentajes de apuestas que había al jugar: negativo significa que el pronóstico fue mejor.</p></article>`;
}

function renderAnalisis() {
  const caja = $('#analisis');
  const a = datos.analisis;
  caja.hidden = false;
  if (!a?.completo) {
    const aviso = !a ? 'El análisis no se ha podido calcular en esta actualización. El resto del panel está al día.'
      : a.sin_analizar.length ? `Hay ${a.sin_analizar.length} jornadas con resultado pendientes de analizar. Entrarán en la próxima actualización.`
        : 'Habrá análisis cuando haya al menos dos jornadas con boleto y resultado.';
    caja.innerHTML = `<h2 id="h-analisis">Análisis</h2><p>${aviso}</p>`;
    return;
  }
  const filtro = a.limpio
    ? `<label class="filtro"><input type="checkbox" id="sin-contaminadas"${sinContaminadas ? ' checked' : ''}> Quitar ${a.contaminadas.map((n) => `J${n}`).join(' y ')}, que se jugaron con cuotas no válidas</label>`
    : '';
  caja.innerHTML = `<h2 id="h-analisis">Análisis</h2>
    <p class="entradilla">${esc(a.respuestas.resumen)}</p>
    <h3>Recomendaciones</h3>
    <div class="recomendaciones">${recomendaciones(a.recomendaciones)}</div>
    ${filtro}
    <div id="bloques" class="bloques"></div>`;
  renderBloques();
}

// ---- Histórico ---

function renderHistorico() {
  const el = $('#historico');
  quitarEsqueleto(el);
  const usadas = [...new Set(datos.jornadas.map((j) => j.estrategia))];
  if (filtroEstrategia && !usadas.includes(filtroEstrategia)) filtroEstrategia = '';
  const opciones = usadas.reverse().map((id) => {
    const n = datos.jornadas.filter((j) => j.estrategia === id).length;
    return `<option value="${esc(id)}"${id === filtroEstrategia ? ' selected' : ''}>${esc(nombreEstrategia(id))} (${n})</option>`;
  }).join('');
  el.innerHTML = `<h2 id="h-historico">Histórico</h2>
    <label class="filtro" for="filtro-estrategia">Estrategia
      <select id="filtro-estrategia"><option value="">Todas (${datos.jornadas.length})</option>${opciones}</select></label>
    <div id="balance"></div><div id="jornadas"></div>`;
  renderJornadas();
}

function renderJornadas() {
  const filas = datos.jornadas
    .filter((j) => !filtroEstrategia || j.estrategia === filtroEstrategia)
    .sort((x, y) => y.jornada - x.jornada);
  const b = filtroEstrategia ? datos.balance_estrategia[filtroEstrategia] : datos.balance;
  $('#balance').innerHTML = b.resueltos
    ? `<dl class="hechos">
      <div><dt>Jugado</dt><dd>${DINERO.format(b.jugado_eur)}</dd></div>
      <div><dt>Cobrado</dt><dd>${DINERO.format(b.cobrado_eur)}</dd></div>
      <div><dt>Saldo</dt><dd class="${b.balance_eur < 0 ? 'negativo' : 'positivo'}">${DINERO.format(b.balance_eur)}</dd></div>
      <div><dt>Cobradas</dt><dd>${b.cobradas} de ${b.resueltos}</dd></div></dl>`
    : '<p class="nota">Estas jornadas son anteriores a los boletos guardados y no tienen importe.</p>';
  $('#jornadas').innerHTML = `<p class="nota">${filas.length} ${filas.length === 1 ? 'jornada' : 'jornadas'}. Abre una para ver partidos, columnas y qué la decidió.</p>
    <ol class="jornadas" role="list">${filas.map(filaJornada).join('')}</ol>`;
}

function porQue(j) {
  const x = datos.analisis?.atribucion?.find((r) => r.jornada === j.jornada);
  if (!x) return '';
  const raros = x.sorpresa > 1 ? 'más raros de lo normal' : x.sorpresa < -1 ? 'más previsibles de lo normal' : 'dentro de lo normal';
  const premio = x.premio_previsto > 0 && x.premio_oficial !== null
    ? ` El premio por ${x.aciertos_max} aciertos fue de ${DINERO.format(x.premio_oficial)}; el modelo de reparto daba ${DINERO.format(x.premio_previsto)}.`
    : '';
  return `<p>${CAUSAS[x.causa].texto} Los resultados fueron ${raros}: ganaron ${x.favoritos} favoritos (se esperaban ${numero(x.favoritos_esperados, 1)}) y hubo ${x.empates} empates.${premio} La probabilidad de cobrar, con las apuestas finales del público, era del ${pct(x.p_cobro)}.</p>`;
}

function filaJornada(j) {
  const cobrado = (j.cobrado_eur ?? 0) > 0;
  const cobroTexto = !j.resuelto ? 'Sin resultado' : j.cobrado_eur === null ? 'Sin importe' : DINERO.format(j.cobrado_eur);
  const acCols = Array.isArray(j.aciertos) && j.aciertos.length === j.lineas.length
    ? `<span class="detalle-cols">${j.aciertos.map((n, k) => (
      `<span class="detalle-col${n >= COBRO_MINIMO ? ' en-premios' : ''}">${COLUMNAS[k]}: ${n}</span>`
    )).join('')}</span>`
    : '';
  const sinEstado = { fase: 'sin' };
  return `<li><details id="j${j.jornada}" data-jornada="${j.jornada}"${abiertas.has(j.jornada) ? ' open' : ''}>
    <summary><span class="resumen-fila">
      <span class="jornada-num">J${j.jornada}</span>
      <span class="jornada-fecha">${esc(fechaCorta(j.fecha_sorteo))}</span>
      <span class="jornada-max">${j.resuelto ? `${j.aciertos_max} aciertos` : 'Pendiente'}${j.pleno_acierto === true ? ' <small>y pleno</small>' : ''}</span>
      <span class="jornada-cobro ${cobrado ? 'positivo' : 'cero'}">${cobroTexto}</span>
    </span></summary>
    <div class="detalle">
      ${porQue(j)}
      <div class="detalle-meta">
        <span>${esc(nombreEstrategia(j.estrategia))}${j.pleno ? `. Pleno al 15 jugado: ${esc(j.pleno)}` : ''}</span>
        ${acCols}
      </div>
      <div class="rejilla">${j.partidos.map((p) => filaPartido(p, j, sinEstado)).join('')}</div>
    </div></details></li>`;
}

function abrirJornada(n) {
  if (filtroEstrategia) { filtroEstrategia = ''; renderHistorico(); }
  const d = document.getElementById(`j${n}`);
  if (!d) return;
  d.open = true;
  d.scrollIntoView({ block: 'start' });
  d.querySelector('summary').focus({ preventScroll: true });
}

// ----------------------------------------------------------------- eventos ---

document.addEventListener('click', async (ev) => {
  const btnCol = ev.target?.closest?.('button[data-col]');
  if (btnCol) {
    const idx = Number(btnCol.dataset.col);
    colActiva = colActiva === idx ? null : idx;
    renderEnJuego();
    anunciar(colActiva === null ? 'Mostrando las cuatro columnas' : `Columna ${COLUMNAS[colActiva]} seleccionada`);
    return;
  }
  const btnIr = ev.target?.closest?.('button[data-ir]');
  if (btnIr) {
    abrirJornada(Number(btnIr.dataset.ir));
    return;
  }
  const btnAccion = ev.target?.closest?.('button[data-accion]');
  if (!btnAccion) return;
  const accion = btnAccion.dataset.accion;
  if (accion === 'refrescar') {
    await sondear({ manual: true });
    return;
  }
  if (accion === 'copiar' && datos?.en_juego !== null) {
    const j = jornadaDe(datos.en_juego);
    if (!j?.lineas?.length) return;
    const texto = [
      ...j.lineas.map((l, k) => `${COLUMNAS[k]}: ${l}`),
      ...(j.pleno ? [`P15: ${j.pleno}`] : []),
    ].join('\n');
    try {
      await navigator.clipboard?.writeText(texto);
      btnAccion.textContent = 'Copiadas';
      anunciar('Columnas copiadas');
      setTimeout(() => { btnAccion.textContent = 'Copiar columnas'; }, 1600);
    } catch {
      anunciar('No se pudo copiar');
    }
  }
});

document.addEventListener('toggle', (ev) => {
  const d = ev.target;
  if (!(d instanceof HTMLDetailsElement) || !d.dataset.jornada) return;
  if (d.open) abiertas.add(Number(d.dataset.jornada)); else abiertas.delete(Number(d.dataset.jornada));
}, true);

document.addEventListener('change', (ev) => {
  if (ev.target.id === 'filtro-estrategia') {
    filtroEstrategia = ev.target.value;
    renderJornadas();
  } else if (ev.target.id === 'sin-contaminadas') {
    sinContaminadas = ev.target.checked;
    renderBloques();
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') ciclo();
});

ciclo();
