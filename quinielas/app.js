// Dashboard de las quinielas: lee data/data.json (estado oficial del repo,
// actualizado en cada ciclo) y completa la jornada en juego con el marcador
// público de ESPN desde el navegador. Sin dependencias ni claves.

import {
  aciertosLinea, buscaEvento, diasAConsultar, estadoPartido, plenoVivo,
} from './live.js';

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard';
const COLUMNAS = ['A', 'B', 'C', 'D'];
const SIGNOS = ['1', 'X', '2'];
const DINERO = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
const DIA = new Intl.DateTimeFormat('es-ES', {
  timeZone: 'Europe/Madrid', weekday: 'short', day: 'numeric', month: 'short',
});
const HORA = new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit' });
const RELOJ = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const MS_VIVO = 30 * 1000;       // hay partidos en juego
const MS_PROXIMO = 2 * 60 * 1000; // quedan partidos por empezar en menos de 3 h
const MS_DATOS = 10 * 60 * 1000;  // nada en juego: solo refrescar data.json

let datos = null;
let eventos = new Map();      // id de ESPN → evento de la última consulta
let consulta = null;         // {objetivos: Set, ultimo: Date, error}
let abiertas = new Set();     // jornadas desplegadas del histórico
let ultimaCarga = 0;
let temporizador = null;
let ocupado = false;

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const jornadaDe = (n) => (n === datos?.proximo?.jornada ? datos.proximo : datos?.jornadas.find((j) => j.jornada === n) ?? null);
const porcentaje = (x) => `${(x * 100).toFixed(1).replace('.', ',')} %`;

// ------------------------------------------------------------------ datos ---

async function cargarDatos() {
  const resp = await fetch(`data/data.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!resp.ok) throw new Error(`data.json HTTP ${resp.status}`);
  datos = await resp.json();
  ultimaCarga = Date.now();
  $('#error').hidden = true;
  $('#temporada').textContent = datos.temporada ?? '';
  $('#generado').textContent = `Datos oficiales actualizados a las ${RELOJ.format(new Date(datos.generado_en))}`;
  renderBalance();
  renderProximo();
  renderHistorico();
  renderEnJuego();
}

async function fetchESPN(dia) {
  const resp = await fetch(`${ESPN}?dates=${dia}&limit=1000`);
  if (!resp.ok) throw new Error(`ESPN HTTP ${resp.status}`);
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

async function sondear() {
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
    eventos = new Map((await Promise.all([...dias].map(fetchESPN))).flat().map((ev) => [String(ev.id), ev]));
  } catch (exc) {
    error = exc.message || String(exc);
  }
  consulta = { objetivos: new Set(nums), ultimo: new Date(), error };
  ocupado = false;
  renderEnJuego();
  renderProximo();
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
    caja.textContent = `No se han podido cargar los datos (${exc.message || exc}). Se reintenta en un minuto.`;
  }
  clearTimeout(temporizador);
  temporizador = setTimeout(ciclo, $('#error').hidden ? espera() : 60 * 1000);
}

// ------------------------------------------------------------------- vista ---

function renderBalance() {
  const b = datos.balance;
  $('#balance').innerHTML = `
    <div class="cifras">
      <div class="cifra"><span class="etiqueta">Jugado</span><b>${DINERO.format(b.jugado_eur)}</b></div>
      <div class="cifra"><span class="etiqueta">Cobrado</span><b>${DINERO.format(b.cobrado_eur)}</b></div>
      <div class="cifra"><span class="etiqueta">Balance</span><b class="${b.balance_eur < 0 ? 'negativo' : 'positivo'}">${DINERO.format(b.balance_eur)}</b></div>
      <div class="cifra"><span class="etiqueta">Jornadas cobradas</span><b>${b.cobradas}<small> de ${b.resueltos}</small></b></div>
    </div>
    <p class="nota">Importes verificados en el escrutinio oficial de cada jornada: ${b.resueltos} sobres resueltos de ${b.sobres}, a ${datos.coste_jornada_eur.toFixed(2).replace('.', ',')} € por jornada. En vivo no se estima ningún premio.</p>`;
}

function resultadoDe(p, estado) {
  if (p.oficial) return { signo: p.oficial, marcador: p.marcador, oficial: true };
  if (estado.fase === 'final') return { signo: estado.signo, marcador: estado.goles.join('-'), oficial: false };
  return { signo: null, marcador: null, oficial: false };
}

function celdas(p, lineas, resultado) {
  const porSigno = { 1: [], X: [], 2: [] };
  lineas.forEach((l, k) => {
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
    return `<span class="${clases.join(' ')}"><b>${s}</b>${jugada ? `<em>${porSigno[s].join('')}</em>` : ''}</span>`;
  }).join('');
}

function marcadorDe(p, estado, res) {
  if (res.signo !== null) {
    return `<span class="marcador final"><b>${esc(res.marcador ?? '')}</b><small>${res.oficial ? 'Oficial' : 'Final'}</small></span>`;
  }
  if (estado.fase === 'en') return `<span class="marcador vivo"><b>${estado.goles.join('-')}</b><small>${esc(estado.minuto)}</small></span>`;
  if (estado.fase === 'descanso') return `<span class="marcador vivo"><b>${estado.goles.join('-')}</b><small>Descanso</small></span>`;
  if (estado.fase === 'prorroga' || estado.fase === 'final_prorroga') {
    return `<span class="marcador"><b>${estado.goles.join('-')}</b><small>Prórroga</small></span>`;
  }
  if (estado.fase === 'aplazado') return '<span class="marcador"><small>Aplazado</small></span>';
  if (p.fecha) {
    const f = new Date(p.fecha);
    return `<span class="marcador previsto"><b>${HORA.format(f)}</b><small>${DIA.format(f)}</small></span>`;
  }
  return '<span class="marcador"><small>Sin horario</small></span>';
}

function filaPartido(p, lineas, estado) {
  const res = resultadoDe(p, estado);
  const clases = ['fila'];
  if (estado.fase === 'en' || estado.fase === 'descanso') clases.push('en-juego');
  if (res.signo !== null) clases.push('decidido');
  const estadoTexto = res.signo !== null
    ? `Resultado ${res.signo}, marcador ${res.marcador}.`
    : `Sin resultado${estado.fase === 'sin' ? ' y sin señal en vivo' : ''}.`;
  return `<div class="${clases.join(' ')}" role="group" aria-label="${esc(`${p.pos}. ${p.local} contra ${p.visitante}. ${estadoTexto}`)}">
    <span class="pos">${p.pos}</span>
    <span class="equipos"><b>${esc(p.local)}</b><b>${esc(p.visitante)}</b></span>
    ${marcadorDe(p, estado, res)}
    <span class="casillas">${celdas(p, lineas, res.signo)}</span></div>`;
}

function resumenLineas(j, estados) {
  const signos = j.partidos.map((p, i) => resultadoDe(p, estados[i]).signo);
  const decididos = signos.filter((s) => s !== null).length;
  const columnas = j.lineas.map((l, k) => {
    const a = aciertosLinea(l, signos);
    return `<div class="columna"><span class="etiqueta">Columna ${COLUMNAS[k]}</span><b>${a.aciertos}</b><small>máx. ${a.maximo}</small></div>`;
  }).join('');
  const pleno = j.partidos[14] ? plenoEstadoDe(j, estados[14] ?? { fase: 'sin' }) : 'sin datos';
  return `<div class="resumen" aria-live="polite">
    <div class="columnas">${columnas}</div>
    <p class="progreso"><span>${decididos} de ${j.n_signos} partidos con resultado.</span>
    <span>Pleno <b>${esc(j.pleno ?? '-')}</b> (${esc(j.pleno_partido ?? '')}): ${pleno}.</span>
    <span>Probabilidad de cobrar estimada al congelar el sobre: ${j.p_cobro === null ? 'sin datos' : porcentaje(j.p_cobro)}.</span></p>
  </div>`;
}

function plenoEstadoDe(j, estado) {
  if (j.pleno_marcador_oficial) {
    return `<b>${esc(j.pleno_marcador_oficial)}</b> ${j.pleno_acierto ? 'acertado' : 'fallado'} (oficial)`;
  }
  if (estado.fase === 'final') {
    return `<b>${estado.goles.join('-')}</b> ${plenoVivo(j.pleno, estado.goles) ? 'acertado' : 'fallado'} (provisional)`;
  }
  if (estado.fase === 'en' || estado.fase === 'descanso') return `en juego, ${estado.goles.join('-')} (provisional)`;
  return 'pendiente';
}

function fuenteDe(j) {
  if (!consulta || !consulta.objetivos.has(j.jornada)) return 'Sin consulta en vivo';
  if (consulta.error) return `ESPN sin respuesta (${esc(consulta.error)})`;
  return `Marcador de ESPN consultado a las ${RELOJ.format(consulta.ultimo)}`;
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
  caja.innerHTML = `
    <header class="cabecera">
      <div><span class="etiqueta">En juego · jornada ${j.jornada}</span><h2>${esc(j.estrategia ?? '')}</h2></div>
      <span class="fuente${consulta?.error ? ' error' : ''}">${fuenteDe(j)}</span>
    </header>
    ${resumenLineas(j, estados)}
    <div class="rejilla">${j.partidos.map((p, i) => filaPartido(p, j.lineas, estados[i])).join('')}</div>
    <p class="nota">Aciertos provisionales hasta el escrutinio oficial. Marcadores de ESPN (fuente no oficial); si hay prórroga, el signo espera al escrutinio.</p>`;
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
  const cierre = j.cierre ? `${DIA.format(new Date(j.cierre))}, ${HORA.format(new Date(j.cierre))}` : 'sin hora publicada';
  const primera = j.partidos.map((p) => p.fecha).filter(Boolean).sort()[0];
  const falta = primera ? (new Date(primera).getTime() - Date.now()) / 3600000 : Infinity;
  const nota = falta < 24
    ? 'El sobre se congela en el primer ciclo dentro de las 20 h previas al cierre.'
    : 'Aún sin sobre: se congela en el primer ciclo dentro de las 20 h previas al cierre; hasta entonces no hay apuesta que mostrar.';
  caja.innerHTML = `
    <header class="cabecera">
      <div><span class="etiqueta">Próximo boleto · jornada ${j.jornada}</span><h2>Cierre ${esc(cierre)}</h2></div>
      <span class="fuente">${falta < 24 ? 'Comienza en menos de 24 h' : 'Sin sobre todavía'}</span>
    </header>
    <div class="rejilla">${j.partidos.map((p, i) => filaPartido(p, [], estados[i])).join('')}</div>
    <p class="nota">${nota}</p>`;
}

function renderHistorico() {
  const filas = [...datos.jornadas].sort((a, b) => b.jornada - a.jornada);
  $('#historico').innerHTML = `
    <header class="cabecera"><div><span class="etiqueta">Histórico</span><h2>${filas.length} jornadas</h2></div></header>
    <ol class="jornadas">${filas.map(filaJornada).join('')}</ol>`;
}

function filaJornada(j) {
  const pleno = j.pleno_acierto === null || j.pleno_acierto === undefined ? '-' : (j.pleno_acierto ? 'sí' : 'no');
  const cobro = j.cobrado_eur === null ? (j.resuelto ? 'sin premio' : 'pendiente') : DINERO.format(j.cobrado_eur);
  const sinEstado = { fase: 'sin' };
  return `<li><details data-jornada="${j.jornada}"${abiertas.has(j.jornada) ? ' open' : ''}>
    <summary><span class="resumen-fila">
      <span class="jornada-num">J${j.jornada}</span>
      <span class="jornada-fecha">${esc(j.fecha_sorteo ?? '')}</span>
      <span class="jornada-max">${j.resuelto ? `${j.aciertos_max} aciertos` : 'sin escrutar'}</span>
      <span class="jornada-pleno">Pleno ${pleno}</span>
      <span class="jornada-cobro${(j.cobrado_eur ?? 0) > 0 ? ' positivo' : ''}">${cobro}</span>
    </span></summary>
    <div class="detalle">
      <p class="nota">${esc(j.estrategia ?? 'estrategia legado')} · ${j.n_signos} signos${j.resuelto ? ' · resultado y premio del escrutinio oficial' : ''}.</p>
      <div class="rejilla">${j.partidos.map((p) => filaPartido(p, j.lineas, sinEstado)).join('')}</div>
    </div></details></li>`;
}

// ----------------------------------------------------------------- arranque ---

document.addEventListener('toggle', (ev) => {
  const d = ev.target;
  if (!(d instanceof HTMLDetailsElement) || !d.dataset.jornada) return;
  if (d.open) abiertas.add(Number(d.dataset.jornada)); else abiertas.delete(Number(d.dataset.jornada));
}, true);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') ciclo();
});

ciclo();
