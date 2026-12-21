// Panel en vivo de La Quiniela: lee data/data.json (estado oficial del repo)
// y completa la jornada en juego con marcadores de ESPN desde el navegador.

import {
  aciertosLinea, buscaEvento, diasAConsultar, estadoPartido, plenoVivo,
} from './live.js';

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard';
const COLUMNAS = ['A', 'B', 'C', 'D'];
const SIGNOS = ['1', 'X', '2'];
const ESTRATEGIAS = {
  bayes_kelly14_hs: 'Kelly HS',
  bayes_kelly15: 'Kelly bayesiano',
  '3mas1_bote': '3+1 Bote',
  '3mas1': '3+1',
  max_p_cash: 'Máx. cobro',
  coverage11: 'Cobertura 11',
  exact14: 'Exacto 14',
  legado_s4: 'Legado',
};
const DINERO = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
const DIA = new Intl.DateTimeFormat('es-ES', {
  timeZone: 'Europe/Madrid', weekday: 'short', day: 'numeric', month: 'short',
});
const FECHA_CORTA = new Intl.DateTimeFormat('es-ES', {
  timeZone: 'Europe/Madrid', day: 'numeric', month: 'short',
});
const HORA = new Intl.DateTimeFormat('es-ES', {
  timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit',
});
const RELOJ = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' });
const MS_VIVO = 30 * 1000;
const MS_PROXIMO = 2 * 60 * 1000;
const MS_DATOS = 10 * 60 * 1000;

let datos = null;
let eventos = new Map();
let consulta = null;      // {objetivos: Set, ultimo: Date, error}
let abiertas = new Set(); // jornadas desplegadas del histórico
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
const nombreEstrategia = (id) => ESTRATEGIAS[id] ?? (id ? String(id) : 'Legado');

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
  el.removeAttribute?.('aria-hidden');
  el.classList?.remove('skeleton');
}

// ------------------------------------------------------------------ datos ---

async function cargarDatos() {
  const resp = await fetch(`data/data.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const prevEnJuego = datos?.en_juego ?? null;
  datos = await resp.json();
  if (datos.en_juego !== prevEnJuego) colActiva = null;
  ultimaCarga = Date.now();
  $('#error').hidden = true;
  $('#temporada').textContent = datos.temporada ?? '';
  $('#generado').textContent = `Actualizado ${RELOJ.format(new Date(datos.generado_en))}`;
  renderBalance();
  renderProximo();
  renderHistorico();
  renderEnJuego();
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

function iniciado(j) {
  const primero = j.partidos.map((p) => p.fecha).filter(Boolean).sort()[0];
  return primero ? Date.now() >= new Date(primero).getTime() - 60 * 60 * 1000 : false;
}

function objetivos() {
  const out = [];
  if (datos.en_juego !== null && !jornadaDe(datos.en_juego)?.resuelto) out.push(datos.en_juego);
  if (datos.proximo && iniciado(datos.proximo)) out.push(datos.proximo.jornada);
  return out;
}

async function sondear({ manual = false } = {}) {
  if (!datos || ocupado) return;
  const nums = objetivos();
  if (!nums.length) {
    consulta = null;
    renderEnJuego();
    renderProximo();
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
  renderEnJuego();
  renderProximo();
  if (manual) anunciar(error ? 'ESPN no responde' : 'Marcadores actualizados');
}

function espera() {
  if (!consulta || consulta.error) return MS_DATOS;
  let vivo = false;
  let proximo = false;
  for (const n of consulta.objetivos) {
    const j = jornadaDe(n);
    estadosDe(j).forEach((e, i) => {
      if (e.fase === 'en' || e.fase === 'descanso') vivo = true;
      const p = j.partidos[i];
      if (e.fase === 'programado' && p.fecha
          && new Date(p.fecha).getTime() - Date.now() < 3 * 3600 * 1000) proximo = true;
    });
  }
  if (vivo) return MS_VIVO;
  if (proximo) return MS_PROXIMO;
  return MS_DATOS;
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

function renderBalance() {
  const b = datos.balance;
  const el = $('#balance');
  quitarEsqueleto(el);
  const coste = `${datos.coste_jornada_eur.toFixed(0)} €/jornada`;
  const plenos = b.plenos > 0 ? ` · ${b.plenos} ${b.plenos === 1 ? 'pleno' : 'plenos'}` : '';
  el.innerHTML = `
    <div class="cifras">
      <div class="cifra"><span class="etiqueta">Jugado</span><b>${DINERO.format(b.jugado_eur)}</b></div>
      <div class="cifra"><span class="etiqueta">Cobrado</span><b>${DINERO.format(b.cobrado_eur)}</b></div>
      <div class="cifra"><span class="etiqueta">Balance</span><b class="${b.balance_eur < 0 ? 'negativo' : 'positivo'}">${DINERO.format(b.balance_eur)}</b></div>
      <div class="cifra"><span class="etiqueta">Cobradas</span><b>${b.cobradas}<small> / ${b.resueltos}</small></b></div>
    </div>
    <p class="nota">${b.resueltos} de ${b.sobres} escrutadas · ${coste}${plenos}</p>`;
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

function filaPartido(p, j, estado, { filtroCol = null, mostrarCasillas = true } = {}) {
  const res = resultadoDe(p, estado);
  const esPleno = p.pos === 15 && j.n_signos === 14 && Boolean(j.pleno);
  const clases = ['fila'];
  if (estado.fase === 'en' || estado.fase === 'descanso') clases.push('en-juego');
  if (res.signo !== null) clases.push('decidido');
  if (esPleno) clases.push('pleno');
  if (!mostrarCasillas) clases.push('sin-casillas');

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
  } else if (mostrarCasillas) {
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
    if (a.aciertos >= 10) clases.push('en-premios');
    else if (a.maximo < 10) clases.push('sin-opcion');
    const pct = Math.min(100, Math.round((a.aciertos / 10) * 100));
    const estadoCol = a.aciertos >= 10 ? 'en premios' : `máx. ${a.maximo}`;
    return `<button type="button" class="${clases.join(' ')}" data-col="${k}" aria-pressed="${colActiva === k}">
      <span class="etiqueta">Col. ${COLUMNAS[k]}</span>
      <span class="columna-num"><b>${a.aciertos}</b><small>${estadoCol}</small></span>
      <span class="barra-col" aria-hidden="true"><i style="width:${pct}%"></i></span>
    </button>`;
  }).join('');

  const pCobro = j.p_cobro !== null && j.p_cobro !== undefined
    ? `<span>Cobro est. <b>${porcentaje(j.p_cobro)}</b></span>`
    : '';
  const filtroNota = colActiva !== null
    ? `<span>Viendo col. <b>${COLUMNAS[colActiva]}</b></span>`
    : '';
  return `<div class="resumen">
    <div class="columnas">${columnas}</div>
    <div class="meta-bar">
      <div class="meta-datos">
        <span><b>${decididos}/${j.n_signos}</b> decididos</span>
        ${pCobro}${filtroNota}
      </div>
      <button type="button" class="btn-accion" data-accion="copiar">Copiar A–D</button>
    </div>
  </div>`;
}

function fuenteDe(j) {
  if (!consulta || !consulta.objetivos.has(j.jornada)) return 'Sin directo';
  if (consulta.error) return `ESPN sin señal`;
  return `ESPN · ${RELOJ.format(consulta.ultimo)}`;
}

function renderEnJuego() {
  const caja = $('#en-juego');
  const j = datos.en_juego === null ? null : jornadaDe(datos.en_juego);
  if (!j) {
    caja.hidden = true;
    caja.innerHTML = '';
    return;
  }
  caja.hidden = false;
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
  const etiquetaEst = nombreEstrategia(j.estrategia);
  caja.innerHTML = `
    <header class="cabecera">
      <div class="cabecera-izq">
        <h2 id="h-en-juego">Jornada ${j.jornada}</h2>
        <span class="pill${hayVivo ? ' vivo' : ''}">${estadoBadge}</span>
        <span class="pill" data-estrategia="${esc(j.estrategia ?? '')}">${esc(etiquetaEst)}</span>
      </div>
      <div class="cabecera-der">
        <span class="fuente${consulta?.error ? ' error' : ''}">${fuenteDe(j)}</span>
        <button type="button" class="btn-accion" data-accion="refrescar" aria-label="Actualizar marcadores">Actualizar</button>
      </div>
    </header>
    ${resumenLineas(j, estados)}
    <div class="rejilla">${j.partidos.map((p, i) => filaPartido(p, j, estados[i], { filtroCol: colActiva })).join('')}</div>
    <p class="nota">Provisional hasta escrutinio oficial. Pulsa A–D para aislar una columna.</p>`;
}

function renderProximo() {
  const caja = $('#proximo');
  const j = datos.proximo;
  if (!j) {
    caja.hidden = true;
    caja.innerHTML = '';
    return;
  }
  caja.hidden = false;
  const estados = estadosDe(j);
  const cierre = j.cierre
    ? `${DIA.format(new Date(j.cierre))} · ${HORA.format(new Date(j.cierre))}`
    : 'por confirmar';
  const primera = j.partidos.map((p) => p.fecha).filter(Boolean).sort()[0];
  const falta = primera ? (new Date(primera).getTime() - Date.now()) / 3600000 : Infinity;
  caja.innerHTML = `
    <header class="cabecera">
      <div class="cabecera-izq">
        <span class="pill">Próxima · J${j.jornada}</span>
        <h2 id="h-proximo">Cierre ${esc(cierre)}</h2>
      </div>
      <span class="fuente">${falta < 24 ? 'Empieza en <24 h' : 'Sin apuesta aún'}</span>
    </header>
    <div class="rejilla">${j.partidos.map((p, i) => filaPartido(p, j, estados[i], { mostrarCasillas: false })).join('')}</div>
    <p class="nota">Apuesta disponible en las 20 h previas al cierre.</p>`;
}

function renderHistorico() {
  const el = $('#historico');
  quitarEsqueleto(el);
  const filas = [...datos.jornadas].sort((a, b) => b.jornada - a.jornada);
  const titulo = `${filas.length} ${filas.length === 1 ? 'jornada' : 'jornadas'}`;
  el.innerHTML = `
    <header class="cabecera">
      <div class="cabecera-izq">
        <h2 id="h-historico">Histórico</h2>
        <span class="pill">${titulo}</span>
      </div>
    </header>
    <ol class="jornadas" role="list">${filas.map(filaJornada).join('')}</ol>`;
}

function filaJornada(j) {
  const cobrado = (j.cobrado_eur ?? 0) > 0;
  let cobroTexto = 'En juego';
  let cobroClase = 'jornada-cobro cero';
  if (j.resuelto) {
    if (j.cobrado_eur === null || j.cobrado_eur === undefined) {
      cobroTexto = '—';
    } else if (cobrado) {
      cobroTexto = DINERO.format(j.cobrado_eur);
      cobroClase = 'jornada-cobro positivo';
    } else {
      cobroTexto = '0,00 €';
    }
  }
  const plenoChip = j.pleno_acierto === true
    ? '<span class="pill acierto">P15</span>'
    : '';
  const maxTexto = j.resuelto
    ? `${j.aciertos_max} ac.`
    : 'Pendiente';
  const acCols = Array.isArray(j.aciertos) && j.aciertos.length
    ? `<span class="detalle-cols">${j.aciertos.map((n, k) => (
      `<span class="detalle-col${n >= 10 ? ' en-premios' : ''}">${COLUMNAS[k]} ${n}</span>`
    )).join('')}</span>`
    : '';
  const sinEstado = { fase: 'sin' };
  return `<li><details data-jornada="${j.jornada}"${abiertas.has(j.jornada) ? ' open' : ''}>
    <summary><span class="resumen-fila">
      <span class="jornada-num">J${j.jornada}</span>
      <span class="jornada-fecha">${esc(fechaCorta(j.fecha_sorteo))}</span>
      <span class="jornada-max">${maxTexto}</span>
      <span class="jornada-pleno">${plenoChip}</span>
      <span class="${cobroClase}">${cobroTexto}</span>
    </span></summary>
    <div class="detalle">
      <div class="detalle-meta">
        <span>${esc(nombreEstrategia(j.estrategia))}${j.pleno ? ` · Pleno ${esc(j.pleno)}` : ''}</span>
        ${acCols}
      </div>
      <div class="rejilla">${j.partidos.map((p) => filaPartido(p, j, sinEstado)).join('')}</div>
    </div></details></li>`;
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
      btnAccion.textContent = 'Copiado';
      anunciar('Columnas copiadas');
      setTimeout(() => { btnAccion.textContent = 'Copiar A–D'; }, 1600);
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

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') ciclo();
});

ciclo();
