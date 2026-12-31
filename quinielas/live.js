// Lógica pura del panel en vivo (sin DOM). Espejo de
// src/quiniela/dashboard/nombres.py: mismas reglas de nombres, mismo
// desempate. Así el navegador puede emparejar por nombre cuando el ciclo no
// pudo fijar el identificador del partido en ESPN.

export const GENERICOS = new Set([
  'cf', 'fc', 'afc', 'ud', 'cd', 'sd', 'if', 'bk', 'fk', 'nk', 'sk',
  'ac', 'as', 'ss', 'ssc', 'usc', 'rc', 'rb', 'ca', 'sad', 'the', 'de', 'club',
]);

const SEXO = /\((m|f|w)\)/gi;
const LIGA_ESPN_ID = {
  SP1: 740, SP2: 3921, CDR: 3951, UCL: 775, UEL: 776, UECL: 20296,
  UWCL: 19483, LIGA_F: 20956,
};
const COMPETICIONES_FEMENINAS = new Set([20956, 19483]);

const sinTildes = (s) => s.normalize('NFKD').replace(/[\p{M}]/gu, '');

/** Palabras identificativas de un nombre. */
export function tokens(nombre) {
  let s = String(nombre ?? '').trim().toLowerCase().replace(SEXO, ' ');
  s = sinTildes(s).replace(/[^a-z0-9]+/g, ' ');
  return s.split(' ').filter((t) => t && !GENERICOS.has(t));
}

function token(a, b) {
  if (a === b) return true;
  const [corto, largo] = a.length <= b.length ? [a, b] : [b, a];
  if (corto.length >= 3) return largo.startsWith(corto);
  return largo.length >= 4 && largo.startsWith(corto);
}

export function mismoEquipo(a, b) {
  if (!a.length || !b.length) return false;
  const [corto, largo] = a.length <= b.length ? [a, b] : [b, a];
  const usados = new Set();
  for (const t of corto) {
    let visto = false;
    for (let i = 0; i < largo.length; i += 1) {
      if (!usados.has(i) && token(t, largo[i])) { usados.add(i); visto = true; break; }
    }
    if (!visto) return false;
  }
  return corto.some((t) => t.length >= 3 || /\d/.test(t));
}

export function nombresEvento(ev) {
  const comp = (ev.competitions || [{}])[0];
  let casa = '';
  let fuera = '';
  for (const c of comp.competitors || []) {
    const n = String(c.team?.displayName ?? '');
    if (c.homeAway === 'home') casa = n;
    else if (c.homeAway === 'away') fuera = n;
  }
  return [casa, fuera];
}

export function idLiga(ev) {
  const m = /~l:(\d+)~/.exec(String(ev.uid ?? ''));
  return m ? Number(m[1]) : null;
}

export function esFemeninoEvento(ev) {
  if (COMPETICIONES_FEMENINAS.has(idLiga(ev))) return true;
  const slug = String(ev.season?.slug ?? '');
  return slug.includes('womens') || slug.includes('women');
}

function literal(a, b) {
  return a.filter((t) => b.includes(t)).length;
}

/** Evento de ESPN que corresponde al partido, o null si no hay uno inequívoco. */
export function buscaEvento(partido, eventos) {
  const local = tokens(partido.local_espn ?? partido.local);
  const visitante = tokens(partido.visitante_espn ?? partido.visitante);
  if (!local.length || !visitante.length) return null;
  const femenino = partido.femenino ?? null;
  const ligaId = LIGA_ESPN_ID[partido.liga] ?? null;
  let mejor = null;
  const hallados = [];
  for (const ev of eventos) {
    if (ligaId !== null && idLiga(ev) !== ligaId) continue;
    const [casa, fuera] = nombresEvento(ev);
    const tc = tokens(casa);
    const tf = tokens(fuera);
    let orientacion = null;
    if (mismoEquipo(local, tc) && mismoEquipo(visitante, tf)) orientacion = 1;
    else if (mismoEquipo(local, tf) && mismoEquipo(visitante, tc)) orientacion = 0;
    if (orientacion === null) continue;
    const fem = esFemeninoEvento(ev);
    if (femenino !== null && fem !== femenino) continue;
    // Clave numérica comparable: sexo coherente, orientación literal y palabras literales.
    const clave = (fem === femenino ? 100 : 0) + orientacion * 10
      + Math.min(9, literal(local, tc) + literal(visitante, tf));
    if (mejor === null || clave > mejor) { mejor = clave; hallados.length = 0; hallados.push(ev); }
    else if (clave === mejor && ev.id !== hallados[0].id) hallados.push(ev);
  }
  return hallados.length === 1 ? hallados[0] : null;
}

const entero = (v) => {
  const n = parseInt(v, 10);
  return Number.isNaN(n) ? null : n;
};

/** Signo 1/X/2 de un marcador. */
export function signoMarcador(g1, g2) {
  if (g1 === null || g2 === null) return null;
  return g1 > g2 ? '1' : g1 === g2 ? 'X' : '2';
}

/** Categoría del pleno: 0, 1, 2 o M (tres o más). */
export function categoria(goles) {
  return goles >= 3 ? 'M' : String(goles);
}

/**
 * Estado de un partido a partir de su evento de ESPN.
 * fase: programado | en | descanso | prorroga | final | final_prorroga |
 *       aplazado | sin
 * En `final_prorroga` (prórroga o penaltis) el marcador no vale para el
 * 1X2 de los 90 minutos: el signo queda pendiente del escrutinio.
 */
export function estadoPartido(ev) {
  const vacio = { fase: 'sin', minuto: null, goles: null, signo: null };
  if (!ev) return vacio;
  const comp = (ev.competitions || [{}])[0];
  const status = comp.status || ev.status || {};
  const tipo = status.type || {};
  const nombre = String(tipo.name || '').toUpperCase();
  const goles = [null, null];
  for (const c of comp.competitors || []) {
    if (c.homeAway === 'home') goles[0] = entero(c.score);
    if (c.homeAway === 'away') goles[1] = entero(c.score);
  }
  const base = { minuto: null, goles, signo: signoMarcador(goles[0], goles[1]) };
  if (/POSTPONED|CANCELED|CANCELLED/.test(nombre)) return { ...base, fase: 'aplazado' };
  const reloj = String(status.displayClock || '');
  if (tipo.state === 'pre') return { ...base, fase: 'programado' };
  if (tipo.state === 'in') {
    if (/^HT/i.test(reloj) || /HALFTIME/.test(nombre)) return { ...base, fase: 'descanso' };
    if (/\bET\b|PEN/i.test(reloj) || /EXTRA|PENALT|SHOOTOUT/.test(nombre)) return { ...base, fase: 'prorroga' };
    return { ...base, fase: 'en', minuto: reloj.replace(/'/g, '′') };
  }
  if (tipo.state === 'post') {
    const segundos = Number(status.clock) || 0;
    if (segundos > 6600 || /PENALT|SHOOTOUT|EXTRA/.test(nombre)) return { ...base, fase: 'final_prorroga' };
    return { ...base, fase: 'final' };
  }
  return { ...base, fase: 'sin' };
}

/** Aciertos de una línea sobre signos decididos; los null siguen pendientes. */
export function aciertosLinea(linea, signos) {
  let aciertos = 0;
  let pendientes = 0;
  for (let i = 0; i < linea.length; i += 1) {
    const s = signos[i];
    if (s === null || s === undefined) pendientes += 1;
    else if (linea[i] === s) aciertos += 1;
  }
  return { aciertos, pendientes, maximo: aciertos + pendientes };
}

/** ¿Acertó la celda del pleno ('2-1', 'M-0') con el marcador final? */
export function plenoVivo(celda, goles) {
  if (!celda || !goles || goles[0] === null || goles[1] === null) return null;
  const [l, v] = celda.split('-');
  return l === categoria(goles[0]) && v === categoria(goles[1]);
}

/** Días de ESPN que hay que consultar para los partidos aún sin decidir. */
export function diasAConsultar(jornada, estados, ahora = new Date()) {
  // ESPN agrupa por día en el horario de EE. UU. (UTC-5): no pedir días futuros.
  const et = new Date(ahora.getTime() - 5 * 3600 * 1000);
  const tope = `${et.getUTCFullYear()}${pad(et.getUTCMonth() + 1)}${pad(et.getUTCDate())}`;
  const dias = new Set();
  jornada.partidos.forEach((p, i) => {
    if (p.oficial || ['final', 'aplazado', 'final_prorroga'].includes(estados[i].fase)) return;
    if (p.espn_dia) dias.add(p.espn_dia);
    else (jornada.dias_espn || []).filter((d) => d <= tope).forEach((d) => dias.add(d));
  });
  return [...dias].sort();
}

function pad(n) {
  return String(n).padStart(2, '0');
}

/**
 * Qué hay que hacer ahora con el boleto.
 * fase: listo (jugar antes del cierre) | pendiente (aún no toca calcularlo) |
 *       inminente (ya en ventana, falta la próxima actualización) |
 *       sin_boleto (cerró sin boleto) | sin_jornada (SELAE no ha publicado otra)
 */
export function estadoBoleto(datos, ahora = new Date()) {
  const enJuego = (datos.jornadas || []).find((j) => j.jornada === datos.en_juego);
  if (enJuego?.cierre && new Date(enJuego.cierre) > ahora) {
    return { fase: 'listo', jornada: enJuego, cierre: new Date(enJuego.cierre), disponible: null };
  }
  const p = datos.proximo;
  if (!p) return { fase: 'sin_jornada', jornada: null, cierre: null, disponible: null };
  if (!p.cierre) return { fase: 'pendiente', jornada: p, cierre: null, disponible: null };
  const cierre = new Date(p.cierre);
  const disponible = new Date(cierre.getTime() - (datos.ventana_horas ?? 0) * 3600 * 1000);
  const fase = cierre <= ahora ? 'sin_boleto' : disponible <= ahora ? 'inminente' : 'pendiente';
  return { fase, jornada: p, cierre, disponible };
}

/** «2 días y 14 h», «3 h y 5 min», «12 min». */
export function tiempoRestante(ms) {
  const min = Math.max(0, Math.floor(ms / 60000));
  const dias = Math.floor(min / 1440);
  const horas = Math.floor((min % 1440) / 60);
  if (dias) return `${dias} ${dias === 1 ? 'día' : 'días'}${horas ? ` y ${horas} h` : ''}`;
  if (horas) return `${horas} h${min % 60 ? ` y ${min % 60} min` : ''}`;
  return `${min} min`;
}
