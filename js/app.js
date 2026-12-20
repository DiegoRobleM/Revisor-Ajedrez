/*
 * Revisor de partidas de ajedrez: interfaz.
 *
 * Archivos de js/:
 *   engine.js    Stockfish en un Web Worker (protocolo UCI y fila de trabajos).
 *   analisis.js  Clasificación de jugadas, fases, reloj, material y estadísticas (sin pantalla).
 *   app.js       Este archivo: revisión de partidas, pestañas y eventos.
 *   puzzle.js    Tablero de ejercicios que usan Problemas y Aprender.
 *   problemas.js Sección Problemas (táctica de la base de lichess).
 *   aprender.js  Sección Aprender; el contenido de las lecciones está en lecciones.js.
 *
 * Flujo de una partida:
 *   parse()    lee el PGN con chess.js y guarda cada posición (FEN), jugada y reloj.
 *   analyze()  pide a Stockfish la evaluación de cada posición.
 *   review()   compara antes y después de cada jugada y la clasifica (en analisis.js).
 *   render*()  dibuja tablero, lista, cuadro de la jugada, gráficos y resumen.
 *
 * Modos del tablero (solo uno a la vez):
 *   partida         recorres la partida (cur = posición actual).
 *   variante (V)    pruebas tus propias jugadas desde una posición de la partida.
 *   entrenamiento (T) buscas la jugada correcta en las posiciones donde hubo errores.
 */
import { Chess } from '../lib/chess.js';
import { Chessground } from '../lib/chessground.min.js';
import { startEngine } from './engine.js';
import {
  CLS, ORDER, BAD, PHASES, SIDE, fig, epd, evalFrom, finalEval, classifyMove, phaseOf,
  bookDepth, openingOf, review, parseClock, clockInfo, fmtTime, sideStats, explain
} from './analisis.js';
import { initProblemas } from './problemas.js';
import { initAprender } from './aprender.js';
{
window.__rv = 1;
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Preferencias guardadas en este navegador.
const save = (k, v) => { try { localStorage.setItem('revisor.' + k, v); } catch (e) {} };
const read = k => { try { return localStorage.getItem('revisor.' + k); } catch (e) { return null; } };

// Primero se intenta Stockfish en WebAssembly (más rápido); si no se puede, la versión asm.js.
const engineUrl = file => new URL('../lib/stockfish/' + file, import.meta.url);
const ENGINES = [
  { name: 'Stockfish 17', ok: () => typeof WebAssembly === 'object', make: () => new Worker(engineUrl('stockfish-17.1-lite-single-03e3232.js')) },
  { name: 'Stockfish 17', ok: () => true, make: () => new Worker(engineUrl('stockfish-17.1-asm-341ff22.js')) }
];
const DEPTH_TIME = { 12: 1000, 15: 2500, 18: 6000 };   // profundidad → tiempo máximo por posición (ms)

const SAMPLE = `[Event "Partida de la Ópera"]
[Site "París"]
[Date "1858.??.??"]
[White "Paul Morphy"]
[Black "Duque de Brunswick y conde Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7
8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7
14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;

/* ---------- Estado ---------- */
let G = null;        // partida: { headers, plies, fens, clock, bookN, opening, phase }
let E = [];          // evaluación del motor de cada posición (desde las blancas)
let F = [];          // evaluación refinada siguiendo la línea jugada
let C = [];          // clasificación de cada jugada (índice 1..N)
let cur = 0, flipped = false, depth = 15;
let gen = 0, running = null, eng = null, engP = null, cg = null;
let V = null;        // variante en curso
let T = null;        // entrenamiento en curso
let book = null;     // libro de aperturas: { has(epd), names: Map(epd → "ECO|Nombre") }
const N = () => G ? G.fens.length - 1 : 0;

/* ---------- Lectura del PGN ---------- */
function castle(t) {
  return t.replace(/(^|[\s.])0-0-0(?=[+#\s!?]|$)/g, '$1O-O-O').replace(/(^|[\s.])0-0(?=[+#\s!?]|$)/g, '$1O-O');
}
// Convierte notación española (R, D, T, A, C) a inglesa (K, Q, R, B, N).
function toEnglish(t) {
  const i = t.lastIndexOf(']');
  const head = i >= 0 ? t.slice(0, i + 1) : '';
  let body = (i >= 0 ? t.slice(i + 1) : t).replace(/\{[^}]*\}/g, ' ').replace(/;[^\n]*/g, ' ');
  const map = { R: 'K', D: 'Q', T: 'R', A: 'B', C: 'N' };
  body = body.replace(/(^|[\s.(])([RDTAC])(?=[a-h1-8]?x?[a-h][1-8])/g, (m, p, l) => p + map[l])
             .replace(/=([DTAC])/g, (m, l) => '=' + map[l]);
  return head + '\n\n' + body;
}
function parse(text) {
  let t = text.replace(/\r/g, '').trim();
  if (!t) throw new Error('Pega un PGN primero.');
  t = castle(t.split(/\n\s*\n(?=\s*\[Event )/)[0]);
  const c = new Chess();
  try { c.loadPgn(t); }
  catch (e1) {
    try { c.loadPgn(toEnglish(t)); }
    catch (e2) { throw new Error('No pude leer el PGN. Revisa que esté completo, desde la primera jugada.'); }
  }
  const hist = c.history({ verbose: true });
  if (!hist.length) throw new Error('Ese PGN no tiene jugadas.');
  const comments = new Map(c.getComments().map(x => [x.fen, x.comment]));
  const game = {
    headers: c.getHeaders(),
    fens: [hist[0].before, ...hist.map(m => m.after)],
    plies: hist.map(m => ({
      san: m.san, uci: m.lan, from: m.from, to: m.to, color: m.color,
      n: +m.before.split(' ')[5], legal: new Chess(m.before).moves().length,
      clk: parseClock(comments.get(m.after))
    }))
  };
  game.clock = clockInfo(game);
  game.bookN = bookDepth(game, book);
  game.opening = openingOf(game, book);
  // Dónde empieza cada fase, para marcarla en el gráfico.
  game.phase = {};
  game.fens.forEach((f, k) => { const ph = phaseOf(f); if (game.phase[ph] == null) game.phase[ph] = k; });
  return game;
}

/* ---------- Motor ---------- */
function ensureEngine() {
  if (!engP) engP = startEngine(ENGINES).then(e => (eng = e), err => { engP = null; throw err; });
  return engP;
}
async function evalPos(fen, ms, tag = 'game', d = depth) {
  const fin = finalEval(fen);
  if (fin) return fin;
  return evalFrom(await eng.go(fen, { depth: d, ms, tag }), fen);
}
function classifyAll() { ({ F, C } = review(G, E, G.bookN)); }

// Para los ejercicios de Aprender que se corrigen con el motor (sin solución fija).
const learnCache = new Map();
function evalCached(fen) {
  if (!learnCache.has(fen)) learnCache.set(fen, evalPos(fen, 2000, 'learn', 16));
  return learnCache.get(fen);
}
async function judgeMove(fenBefore, m, accept) {
  await ensureEngine();
  const a = await evalCached(fenBefore), o = await evalCached(m.after);
  const c = classifyMove(a, o, { color: m.color, uci: m.lan, legal: 2 }, a.best);
  const good = ['mejor', 'excelente', 'buena'].includes(c.k), minor = m.piece === 'n' || m.piece === 'b';
  if (accept === 'win') {
    const ok = (m.color === 'w' ? o.w : 100 - o.w) >= 85;
    return { ok, best: a.best, text: ok ? 'mantiene la victoria.' : 'deja escapar la victoria.' };
  }
  if (accept === 'draw') {
    const ok = (m.color === 'w' ? o.w : 100 - o.w) >= 35;
    return { ok, best: a.best, text: ok ? 'consigue las tablas.' : 'pierde: ahora el rival gana.' };
  }
  if (accept === 'develop') {
    return { ok: minor && good, best: a.best, text: minor && good ? 'desarrolla una pieza a una buena casilla.' : minor ? `${CLS[c.k].t}: hay mejores casillas para esa pieza.` : 'no desarrolla un caballo ni un alfil.' };
  }
  return { ok: c.k === 'mejor' || c.k === 'excelente', best: a.best, text: CLS[c.k].t + '.' };
}
async function bestFor(fen) { await ensureEngine(); return (await evalCached(fen)).best; }

async function analyze() {
  if (!G) return;
  const my = ++gen;
  setMsg('Preparando el análisis…', 0);
  eng?.stop('game');
  await running;
  if (my !== gen) return;
  E = []; C = []; F = [];
  renderMoves(); renderAll();
  running = (async () => {
    try {
      if (!eng) setMsg('Cargando Stockfish 17 (unos 7 MB; la primera vez tarda un poco)…', 0.02);
      await ensureEngine();
      const total = G.fens.length, ms = DEPTH_TIME[depth] || 2500;
      for (let i = 0; i < total; i++) {
        if (my !== gen) return;
        setMsg(`Analizando posición ${i + 1} de ${total}…`, (i + 0.3) / total);
        const o = await evalPos(G.fens[i], ms);
        if (my !== gen) return;
        E[i] = o;
        afterEval();
      }
      setMsg(`Análisis completo · ${eng.name}, profundidad ${depth}`, 1);
    } catch (e) {
      if (my === gen) setMsg('No se pudo cargar el motor de análisis. Recarga la página o pulsa Analizar de nuevo.', 0, true);
      eng?.kill(); eng = null; engP = null;
    }
  })();
}

/* ---------- Textos de apoyo ---------- */
function evalStr(o) {
  if (!o) return '';
  if (o.over === 'mate') return o.w === 100 ? '1-0' : '0-1';
  if (o.over === 'tablas') return '½-½';
  if (o.mate != null) return (o.mate > 0 ? '+' : '−') + 'M' + Math.abs(o.mate);
  return (o.cp >= 0 ? '+' : '−') + (Math.abs(o.cp) / 100).toFixed(1);
}
function sanOf(fen, uci) {
  try { return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san; }
  catch (e) { return uci; }
}
function pvLine(fen, pv, max = 6) {
  const c = new Chess(fen); let out = '';
  for (const u of pv.slice(0, max)) {
    const n = c.moveNumber(), white = c.turn() === 'w';
    let m;
    try { m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch (e) { break; }
    out += (white ? `${n}. ` : (out ? '' : `${n}… `)) + fig(m.san) + ' ';
  }
  return out.trim();
}
const nameOf = col => { const v = col === 'w' ? G.headers.White : G.headers.Black; return v && v !== '?' ? v : (col === 'w' ? 'Blancas' : 'Negras'); };
const moveLabel = i => { const p = G.plies[i - 1]; return `${p.n}${p.color === 'w' ? '.' : '…'} ${fig(p.san)}`; };
const badge = k => `<span class="badge" style="background:${CLS[k].c}" title="${CLS[k].n}">${CLS[k].s}</span>`;
const badgeSvg = k => `<g transform="translate(82 18)"><circle r="18" fill="${CLS[k].c}" stroke="#fff" stroke-width="4"/><text y="${CLS[k].s.length > 1 ? 7 : 8}" text-anchor="middle" font-size="${CLS[k].s.length > 1 ? 19 : 23}" font-weight="800" font-family="Arial,Helvetica,sans-serif" fill="#fff">${CLS[k].s}</text></g>`;
const arrow = (uci, brush) => ({ orig: uci.slice(0, 2), dest: uci.slice(2, 4), brush });
function openingText() {
  if (G.opening) return `${G.opening.name} (${G.opening.eco})`;
  const h = G.headers;
  if (h.Opening) return h.Opening;
  if (h.ECOUrl) return decodeURIComponent(h.ECOUrl.split('/').pop() || '').replace(/-/g, ' ');
  return '';
}

/* ---------- Dibujo ---------- */
function setMsg(t, frac, err) {
  $('msg').textContent = t;
  $('prog').style.width = Math.round(Math.max(0, Math.min(1, frac)) * 100) + '%';
  $('status').className = 'status' + (err ? ' err' : '');
}

function renderMoves() {
  const rows = [];
  G.plies.forEach((p, j) => {
    const i = j + 1;
    if (p.color === 'w' || !rows.length || rows.at(-1).n !== p.n) rows.push({ n: p.n });
    rows.at(-1)[p.color] = i;
  });
  const cell = i => {
    if (!i) return '<span></span>';
    const p = G.plies[i - 1];
    return `<button type="button" class="mv" id="m${i}" data-i="${i}">${esc(fig(p.san))}<em hidden></em>` +
      (p.spent != null ? `<small>${fmtTime(p.spent)}</small>` : '') + '</button>';
  };
  $('moves').scrollTop = 0;
  $('moves').innerHTML = rows.map(r => `<div class="mrow"><span>${r.n}.</span>${cell(r.w)}${cell(r.b)}</div>`).join('');
}
function updateCell(i) {
  const el = $('m' + i), c = C[i];
  if (!el) return;
  const em = el.querySelector('em');
  if (c && BAD.has(c.k)) {
    em.hidden = false; em.textContent = CLS[c.k].s; em.style.background = CLS[c.k].c;
    el.style.color = CLS[c.k].c;
  } else { em.hidden = true; em.textContent = ''; el.style.color = ''; }
  el.title = c ? CLS[c.k].n : '';
  el.classList.toggle('book', c?.k === 'teoria');
}

function renderPlayers(acc) {
  const h = G.headers;
  const card = col => {
    const elo = col === 'w' ? h.WhiteElo : h.BlackElo, a = acc?.[col];
    return `<span class="sw" style="background:${col === 'w' ? '#f4f1ec' : '#2a2622'}"></span><span>${esc(nameOf(col))}</span>` +
      (elo && elo !== '?' ? `<span class="elo">(${esc(elo)})</span>` : '') +
      (a != null ? `<span class="acc">Precisión ${a.toFixed(1)}</span>` : '');
  };
  $('ptop').innerHTML = card(flipped ? 'w' : 'b');
  $('pbot').innerHTML = card(flipped ? 'b' : 'w');
}

// Casillas a las que puede ir cada pieza, en el formato que pide chessground.
function destsOf(ch) {
  const d = new Map();
  for (const m of ch.moves({ verbose: true })) {
    if (!d.has(m.from)) d.set(m.from, []);
    d.get(m.from).push(m.to);
  }
  return d;
}
// Qué debe mostrar el tablero según el modo.
function boardState() {
  if (T) {
    if (!T.items.length || T.done) return { fen: G.fens[cur], p: cur ? G.plies[cur - 1] : null, shapes: [], movable: false };
    const i = T.items[T.k], best = E[i - 1]?.best, s = { fen: G.fens[i - 1], p: i >= 2 ? G.plies[i - 2] : null, shapes: [], movable: !T.ok && !T.busy };
    if (T.try) { s.fen = T.try.fen; s.p = T.try.m; }
    if (T.hint && best && !T.ok) s.shapes.push({ orig: best.slice(0, 2), brush: 'green' });
    if (T.shown && best) s.shapes.push(arrow(best, 'green'));
    if (T.try && T.res) s.shapes.push({ orig: T.try.m.to, customSvg: { html: badgeSvg(T.res) } });
    return s;
  }
  let fen, p, c, before, now;
  if (V) { fen = V.fens[V.i]; p = V.i ? V.moves[V.i - 1] : null; c = V.cls[V.i]; before = V.ev[V.i - 1]; now = V.ev[V.i]; }
  else { fen = G.fens[cur]; p = cur ? G.plies[cur - 1] : null; c = C[cur]; before = E[cur - 1]; now = E[cur]; }
  const shapes = [];
  if (p && c) {
    if (before?.best && !['mejor', 'forzada', 'teoria'].includes(c.k)) shapes.push(arrow(before.best, 'green'));
    shapes.push({ orig: p.to, customSvg: { html: badgeSvg(c.k) } });
  }
  if ($('hint').checked && now?.best) shapes.push(arrow(now.best, 'blue'));
  return { fen, p, shapes, movable: true };
}
// Solo se reconfigura el tablero cuando cambia la posición, para no cortar una pieza que estés arrastrando.
let boardKey = '', shapeKey = '';
function renderBoard() {
  if (view !== 'revisar') return;   // con la pestaña oculta el tablero no tiene tamaño; se dibuja al volver
  const s = boardState(), ch = new Chess(s.fen), turn = ch.turn() === 'w' ? 'white' : 'black';
  const key = [s.fen, s.p?.uci || s.p?.lan, flipped, s.movable].join('|');
  if (key !== boardKey) {
    boardKey = key;
    const canMove = s.movable && !ch.isGameOver();
    cg.set({
      fen: s.fen, turnColor: turn, orientation: flipped ? 'black' : 'white',
      lastMove: s.p ? [s.p.from, s.p.to] : undefined, check: ch.inCheck() ? turn : false,
      movable: { color: canMove ? turn : undefined, dests: canMove ? destsOf(ch) : new Map() }
    });
  }
  const sk = JSON.stringify(s.shapes);
  if (sk !== shapeKey) { shapeKey = sk; cg.setAutoShapes(s.shapes); }
}

function renderBar() {
  const o = T ? (T.items.length && !T.done ? F[T.items[T.k] - 1] : F[cur]) : V ? V.ev[V.i] : F[cur];
  const bar = $('ebar'), fill = bar.querySelector('i'), lab = bar.querySelector('b');
  bar.classList.toggle('flip', flipped);
  if (!o) { lab.textContent = ''; return; }
  fill.style.height = o.w.toFixed(1) + '%';
  const whiteSide = o.w >= 50;
  lab.textContent = evalStr(o).replace('+', '').replace('−M', 'M');
  lab.style.color = whiteSide ? '#2a2622' : '#f4f1ec';
  const atBottom = whiteSide !== flipped;
  lab.style.top = atBottom ? 'auto' : '0'; lab.style.bottom = atBottom ? '0' : 'auto';
}

/* ---------- Cuadro de la jugada (altura fija) ---------- */
function setCard(body, foot = '') { $('nowb').innerHTML = body; $('nowf').innerHTML = foot; }
function renderCard() { if (T) renderTrainCard(); else if (V) renderVarCard(); else renderGameCard(); }

function moveNotes(p, c, a, o) {
  const mover = p.color === 'w' ? 1 : -1, notes = [];
  if (BAD.has(c.k)) notes.push(`Cuesta ${Math.round(c.loss)} % de probabilidad de ganar.`);
  if (a?.mate != null && Math.sign(a.mate) === mover && !(o.mate != null && Math.sign(o.mate) === mover) && o.over !== 'mate') notes.push(`Se dejó escapar un mate en ${Math.abs(a.mate)}.`);
  if (o.mate != null && Math.sign(o.mate) === -mover) notes.push(`Ahora el rival tiene mate en ${Math.abs(o.mate)}.`);
  return notes.length ? `<p>${notes.join(' ')}</p>` : '';
}
function evalBlock(o, fen, pv, note) {
  if (o.over === 'mate') return '<p><b>Jaque mate.</b></p>';
  if (o.over === 'tablas') return '<p><b>Tablas.</b></p>';
  const line = pvLine(fen, pv);
  return `<p>Evaluación: <b>${evalStr(o)}</b> <span class="muted">(${note})</span></p>` +
    (line ? `<p class="pv">Continuación del motor: ${esc(line)}</p>` : '');
}
// Encabezado, explicación y evaluación de una jugada (de la partida o de una variante).
function moveDetail({ label, p, c, a, o, best, fenBefore, fenAfter, pvAfter, line, note, extra = '' }) {
  let h = `<h2>${badge(c.k)}<span>${esc(label)}</span></h2><p><b>${esc(fig(p.san))}</b> ${CLS[c.k].t}.`;
  if (!['mejor', 'forzada', 'teoria'].includes(c.k) && best) h += ` Mejor era <b>${esc(fig(sanOf(fenBefore, best)))}</b>.`;
  h += extra + '</p>' + moveNotes(p, c, a, o);
  const ex = explain(fenBefore, fenAfter, p, pvAfter, a?.pv || [], c);
  if (ex) h += `<p class="ex">${esc(ex)}</p>`;
  return h + evalBlock(o, fenAfter, line, note);
}

function renderGameCard() {
  if (cur === 0) {
    const op = openingText();
    setCard('<h2>Posición inicial</h2>' + (op ? `<p>Apertura: <b>${esc(op)}</b></p>` : '') +
      (F[0] ? `<p>Evaluación: <b>${evalStr(F[0])}</b></p>` : '') +
      '<p class="muted">Avanza con ▶ o con las flechas del teclado, o mueve una pieza para probar una variante.</p>');
    return;
  }
  const p = G.plies[cur - 1], c = C[cur], o = F[cur];
  const time = p.spent != null ? `<p class="muted">Tiempo usado: ${fmtTime(p.spent)}${p.clk != null ? ` · le quedaban ${fmtTime(p.clk)}` : ''}</p>` : '';
  if (!c) { setCard(`<h2>${esc(moveLabel(cur))}</h2><p class="muted">Analizando esta jugada…</p>` + time); return; }
  const via = o.via ?? cur;
  let h = moveDetail({
    label: moveLabel(cur), p, c, a: F[cur - 1], o, best: E[cur - 1]?.best,
    fenBefore: G.fens[cur - 1], fenAfter: G.fens[cur], pvAfter: E[cur]?.pv || [],
    line: G.plies.slice(cur, via).map(q => q.uci).concat(E[via]?.pv || []),
    note: o.via ? 'siguiendo la línea de la partida' : 'profundidad ' + o.depth,
    extra: G.bookN && cur === G.bookN + 1 ? ' <span class="muted">Aquí termina la teoría.</span>' : ''
  });
  setCard(h + time);
}

function markCurrent() {
  document.querySelectorAll('.mv.cur').forEach(b => b.classList.remove('cur'));
  const i = T && T.items.length && !T.done ? T.items[T.k] : V ? V.base : cur;
  const el = $('m' + i);
  if (el) {
    el.classList.add('cur');
    const box = $('moves'), r = el.getBoundingClientRect(), br = box.getBoundingClientRect();
    if (r.top < br.top || r.bottom > br.bottom) box.scrollTop += r.top - br.top - box.clientHeight / 2 + r.height / 2;
  }
}
const markerPly = () => T && T.items.length && !T.done ? T.items[T.k] : V ? V.base : cur;

function drawChart() {
  const svg = $('chart'), W = svg.clientWidth || 600, H = 140;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  if (!G) { svg.innerHTML = ''; return; }
  const n = N(), x = i => n ? i / n * W : 0, y = w => H - w / 100 * H;
  const pts = [];
  for (let i = 0; i <= n && F[i]; i++) pts.push(`L${x(i).toFixed(1)} ${y(F[i].w).toFixed(1)}`);
  const area = pts.length ? `M0 ${H} ${pts.join(' ')} L${x(pts.length - 1).toFixed(1)} ${H} Z` : '';
  let dots = '', phases = '';
  for (let i = 1; i <= n; i++) {
    const c = C[i];
    if (c && BAD.has(c.k)) dots += `<circle cx="${x(i).toFixed(1)}" cy="${y(F[i].w).toFixed(1)}" r="5" fill="${CLS[c.k].c}" stroke="#fff" stroke-width="1.5"><title>${esc(moveLabel(i))}: ${CLS[c.k].n}</title></circle>`;
  }
  for (const k of ['apertura', 'medio', 'final']) {
    const at = G.phase[k];
    if (at == null) continue;
    const px = x(at);
    if (at > 0) phases += `<line x1="${px.toFixed(1)}" x2="${px.toFixed(1)}" y1="0" y2="${H}" stroke="#8a7f74" stroke-dasharray="2 3"/>`;
    phases += `<text x="${(px + 5).toFixed(1)}" y="14" font-size="11" fill="#a89a8c">${PHASES[k]}</text>`;
  }
  const m = x(markerPly());
  svg.innerHTML = `<path d="${area}" fill="#efebe5"/>` + phases +
    `<line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="#8a7f74" stroke-dasharray="3 4"/>` +
    `<line x1="${m.toFixed(1)}" x2="${m.toFixed(1)}" y1="0" y2="${H}" style="stroke:var(--acc)" stroke-width="2.5"/>` + dots;
}

// Tiempo usado en cada jugada: blancas hacia arriba, negras hacia abajo.
function drawTime() {
  const box = $('tbox'), svg = $('tchart');
  if (!G?.clock) { box.hidden = true; return; }
  box.hidden = false;
  const W = svg.clientWidth || 600, H = 110, mid = H / 2, n = G.plies.length, bw = W / n;
  const max = Math.max(1, ...G.plies.map(p => p.spent || 0));
  let bars = '';
  G.plies.forEach((p, j) => {
    if (p.spent == null) return;
    const i = j + 1, c = C[i], h = Math.max(1.5, p.spent / max * (mid - 4));
    const col = c && BAD.has(c.k) ? CLS[c.k].c : (p.color === 'w' ? '#efebe5' : '#8a7f74');
    bars += `<rect x="${(j * bw + bw * 0.15).toFixed(1)}" y="${(p.color === 'w' ? mid - h : mid).toFixed(1)}" width="${Math.max(1, bw * 0.7).toFixed(1)}" height="${h.toFixed(1)}" fill="${col}"><title>${esc(moveLabel(i))}: ${fmtTime(p.spent)}</title></rect>`;
  });
  const m = (Math.max(1, markerPly()) - 0.5) * bw;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = `<line x1="0" x2="${W}" y1="${mid}" y2="${mid}" stroke="#5c524a"/>` + bars +
    `<line x1="${m.toFixed(1)}" x2="${m.toFixed(1)}" y1="0" y2="${H}" style="stroke:var(--acc)" stroke-width="2"/>`;
}

function renderSummary() {
  const sw = sideStats(G, C, 'w', G.clock), sb = sideStats(G, C, 'b', G.clock), st = { w: sw, b: sb };
  const done = E.length === G.fens.length;
  renderPlayers({ w: sw.acc, b: sb.acc });
  const card = col => `<div class="acard"><div class="nm">${esc(nameOf(col))}</div><div class="big">${st[col].acc != null ? st[col].acc.toFixed(1) : '–'}</div><small>precisión${done ? '' : ' (parcial)'}</small></div>`;
  $('accs').innerHTML = card('w') + card('b');
  $('counts').innerHTML = '<thead><tr><th>Jugadas</th><th class="n">Blancas</th><th class="n">Negras</th></tr></thead><tbody>' +
    ORDER.map(k => `<tr><td>${badge(k)}${CLS[k].n}</td><td class="n">${sw.cnt[k] || 0}</td><td class="n">${sb.cnt[k] || 0}</td></tr>`).join('') + '</tbody>';
  const phCell = s => s.n ? `${s.acc.toFixed(1)}<small>${s.bad ? ` · ${s.bad} con error` : ''}</small>` : '–';
  $('phases').innerHTML = '<thead><tr><th>Precisión por fase</th><th class="n">Blancas</th><th class="n">Negras</th></tr></thead><tbody>' +
    Object.keys(PHASES).map(k => `<tr><td>${PHASES[k]}</td><td class="n">${phCell(sw.ph[k])}</td><td class="n">${phCell(sb.ph[k])}</td></tr>`).join('') + '</tbody>';
  if (G.clock) {
    const row = (label, f) => `<tr><td>${label}</td><td class="n">${f(sw)}</td><td class="n">${f(sb)}</td></tr>`;
    $('clock').hidden = false;
    $('clock').innerHTML = `<thead><tr><th>Uso del tiempo</th><th class="n">Blancas</th><th class="n">Negras</th></tr></thead><tbody>` +
      row('Tiempo medio por jugada', s => fmtTime(s.avgSpent) || '–') +
      row(`Errores con poco tiempo (menos de ${fmtTime(G.clock.low)})`, s => s.pressureBad) +
      row('Errores jugando muy rápido (menos de 3 s)', s => s.fastBad) + '</tbody>';
  } else $('clock').hidden = true;
  const op = openingText();
  $('opening').innerHTML = op ? `Apertura: <b>${esc(op)}</b>${G.bookN ? ` · la teoría llega hasta ${esc(moveLabel(G.bookN))}` : ''}` : '';
  let worst = 0;
  for (let i = 1; i < C.length; i++) if (C[i] && BAD.has(C[i].k) && (!worst || C[i].loss > C[worst].loss)) worst = i;
  $('gtitle').textContent = worst ? `Momento clave: ${moveLabel(worst)} (${CLS[C[worst].k].n.toLowerCase()})`
    : done ? 'Partida sin imprecisiones ni errores' : 'Evolución de la partida';
  $('train').disabled = !C.some(c => c && BAD.has(c.k));
}

function renderCurrent() { renderBoard(); renderBar(); renderCard(); markCurrent(); drawChart(); drawTime(); refreshLines(); }
function renderAll() { renderPlayers(); renderSummary(); renderCurrent(); }

function afterEval() {
  classifyAll();
  for (let i = 1; i <= N(); i++) updateCell(i);
  renderSummary();
  renderBoard(); renderBar();
  if (!V && !T) renderGameCard();
  drawChart(); drawTime();
}

function go(i) { if (!G) return; V = null; T = null; cur = Math.max(0, Math.min(N(), i)); renderCurrent(); }

function load(text, isSample, ply) {
  let g;
  try { g = parse(text); }
  catch (e) { $('perr').textContent = e.message; $('perr').hidden = false; return false; }
  $('perr').hidden = true;
  G = g; E = []; C = []; F = []; V = null; T = null;
  linesCache.clear();
  cur = ply != null ? Math.min(ply, N()) : isSample ? Math.min(19, N()) : 0;
  $('sample').hidden = !isSample;
  renderMoves(); renderAll();
  analyze();
  return true;
}

/* ---------- Jugadas en el tablero ---------- */
function askPromotion(color) {
  const box = $('promo');
  const set = color === 'w' ? { q: '♕', r: '♖', b: '♗', n: '♘' } : { q: '♛', r: '♜', b: '♝', n: '♞' };
  box.querySelectorAll('button[data-p]').forEach(b => { b.textContent = set[b.dataset.p]; });
  box.hidden = false;
  box.querySelector('button[data-p]').focus();
  return new Promise(res => {
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } };
    const done = v => { box.hidden = true; box.onclick = null; removeEventListener('keydown', onKey, true); res(v); };
    box.onclick = e => { const b = e.target.closest('button'); if (b) done(b.dataset.p || null); };
    addEventListener('keydown', onKey, true);
  });
}
const boardFen = () => T && T.items.length && !T.done ? G.fens[T.items[T.k] - 1] : V ? V.fens[V.i] : G.fens[cur];

async function onUserMove(orig, dest) {
  const fen = boardFen(), ch = new Chess(fen), pc = ch.get(orig);
  let promotion;
  if (pc?.type === 'p' && (dest[1] === '8' || dest[1] === '1')) {
    promotion = await askPromotion(pc.color);
    if (!promotion) { boardKey = ''; renderBoard(); return; }
  }
  let m;
  try { m = ch.move({ from: orig, to: dest, promotion }); }
  catch (e) { boardKey = ''; renderBoard(); return; }
  playMove(m, fen);
}
function playMove(m, fen) {
  if (T) { trainMove(m); return; }
  // Si es la misma jugada de la partida, solo se avanza.
  if (!V && cur < N() && G.plies[cur].uci === m.lan) { go(cur + 1); return; }
  if (!V) V = { base: cur, fens: [fen], moves: [], ev: [], cls: [], i: 0 };
  addVarMove(m);
  evalVariation();
}

/* ---------- Variantes ---------- */
// V: desde qué jugada sale (base), posiciones, jugadas, evaluaciones, clasificaciones y posición actual (i).
function addVarMove(m, auto) {
  const v = V;
  // Una jugada nueva desde la mitad de la variante reemplaza lo que venía después.
  v.fens.length = v.i + 1; v.moves.length = v.i; v.ev.length = v.i + 1; v.cls.length = v.i + 1;
  v.moves.push({ san: m.san, uci: m.lan, from: m.from, to: m.to, color: m.color, n: +m.before.split(' ')[5], legal: new Chess(m.before).moves().length, auto: !!auto });
  v.fens.push(m.after);
  v.i++;
  renderCurrent();
}
function classifyVar(v) {
  for (let k = 1; k < v.fens.length; k++) {
    const a = v.ev[k - 1], b = v.ev[k];
    v.cls[k] = a && b ? classifyMove(a, b, v.moves[k - 1], a.best) : undefined;
  }
}
async function evalVariation() {
  const v = V;
  if (!v || v.busy) return;
  v.busy = true;
  try {
    await ensureEngine();
    while (V === v) {
      const k = v.fens.findIndex((f, j) => !v.ev[j]);
      if (k < 0) {
        // Todo evaluado: si está activado, el motor responde a tu última jugada.
        const last = v.fens.length - 1, o = v.ev[last];
        if ($('reply').checked && last > 0 && v.i === last && !v.moves[last - 1].auto && o?.best) {
          const b = o.best;
          addVarMove(new Chess(v.fens[last]).move({ from: b.slice(0, 2), to: b.slice(2, 4), promotion: b[4] }), true);
          continue;
        }
        break;
      }
      const fen = v.fens[k];
      const o = k === 0 && E[v.base] ? E[v.base] : await evalPos(fen, DEPTH_TIME[depth] || 2500, 'var');
      if (V !== v) break;
      if (v.fens[k] === fen) v.ev[k] = o;   // si la variante cambió mientras pensaba, se descarta
      classifyVar(v);
      renderBoard(); renderBar(); renderVarCard();
    }
  } catch (e) {
    if (V === v) { v.err = true; renderVarCard(); }
  } finally {
    v.busy = false;
  }
}
function vgo(i) { if (!V) return; V.i = Math.max(0, Math.min(V.fens.length - 1, i)); renderCurrent(); }
function exitVariation() { V = null; renderCurrent(); }
function undoVar() {
  const v = V; if (!v) return;
  let len = v.moves.length;
  if (len && v.moves[len - 1].auto) len--;   // con la respuesta del motor se deshacen las dos
  if (len) len--;
  if (!len) { exitVariation(); return; }
  v.moves.length = len; v.fens.length = len + 1; v.ev.length = len + 1; v.cls.length = len + 1;
  v.i = Math.min(v.i, len);
  renderCurrent();
}
function renderVarCard() {
  const v = V;
  let line = '';
  v.moves.forEach((m, k) => {
    const i = k + 1, c = v.cls[i];
    if (m.color === 'w') line += `<span class="vn">${m.n}.</span>`;
    else if (k === 0) line += `<span class="vn">${m.n}…</span>`;
    const mark = c && c.k !== 'excelente' && c.k !== 'buena' ? `<sup style="color:${CLS[c.k].c}">${CLS[c.k].s}</sup>` : '';
    line += `<button type="button" class="vm${v.i === i ? ' cur' : ''}" data-v="${i}">${esc(fig(m.san))}${mark}</button>`;
  });
  let h = `<div class="vhead"><h2>Variante</h2><span class="muted">${v.base ? 'desde ' + esc(moveLabel(v.base)) : 'desde la posición inicial'}</span></div>`;
  if (line) h += `<div class="vline">${line}</div>`;
  if (!v.i) h += '<p class="muted">Mueve una pieza para probar una jugada.</p>';
  else if (v.err) h += '<p class="perr">No se pudo analizar la variante.</p>';
  else {
    const p = v.moves[v.i - 1], c = v.cls[v.i], a = v.ev[v.i - 1], o = v.ev[v.i];
    if (!c) h += `<p class="muted">Analizando ${esc(fig(p.san))}…</p>`;
    else h += '<div class="vdet">' + moveDetail({
      label: `${p.n}${p.color === 'w' ? '.' : '…'} ${fig(p.san)}`, p, c, a, o, best: a.best,
      fenBefore: v.fens[v.i - 1], fenAfter: v.fens[v.i], pvAfter: o.pv || [], line: o.pv || [],
      note: 'profundidad ' + o.depth, extra: p.auto ? ' <span class="muted">(respuesta del motor)</span>' : ''
    }) + '</div>';
  }
  setCard(h, '<button type="button" class="go" data-act="back">Volver a la partida</button><button type="button" data-act="undo">Deshacer</button>');
}

/* ---------- Las 3 mejores jugadas de la posición ---------- */
const linesCache = new Map();
let linesBusy = false;
function linesFen() { return !G || T ? null : boardFen(); }
function refreshLines() {
  const box = $('lines'), fen = linesFen();
  if (!fen) { box.innerHTML = `<p class="lmsg muted">${T ? 'Ocultas mientras entrenas.' : ''}</p>`; return; }
  if (new Chess(fen).isGameOver()) { box.innerHTML = '<p class="lmsg muted">La partida terminó en esta posición.</p>'; return; }
  const got = linesCache.get(fen);
  if (got) { renderLines(fen, got); return; }
  box.innerHTML = '<p class="lmsg muted">Calculando las mejores jugadas…</p>';
  if (!linesBusy) fetchLines();
}
async function fetchLines() {
  linesBusy = true;
  try {
    await ensureEngine();
    for (;;) {
      const fen = linesFen();
      if (!fen || linesCache.has(fen) || new Chess(fen).isGameOver()) break;
      const r = await eng.go(fen, { depth: Math.min(depth, 16), ms: 1500, tag: 'lines', multipv: 3 });
      linesCache.set(fen, r.lines.map(l => evalFrom(l, fen)));
      if (linesFen() === fen) renderLines(fen, linesCache.get(fen));
    }
  } catch (e) {
    $('lines').innerHTML = '<p class="lmsg muted">No se pudieron calcular.</p>';
  } finally {
    linesBusy = false;
  }
}
function renderLines(fen, lines) {
  $('lines').innerHTML = lines.map(o =>
    `<button type="button" class="line" data-u="${esc(o.pv[0] || '')}" title="Jugar esta jugada"><b>${evalStr(o)}</b><span>${esc(pvLine(fen, o.pv, 8))}</span></button>`).join('');
}

/* ---------- Entrena tus errores ---------- */
// T: bando, posiciones con error (items), en cuál vas (k), intentos y aciertos a la primera.
function trainItems(side) {
  const pick = ks => C.map((c, i) => c && G.plies[i - 1].color === side && ks.includes(c.k) ? i : 0).filter(Boolean);
  const main = pick(['error', 'grave']);
  return main.length ? main : pick(['imprecision']);
}
function startTraining() {
  if (!G) return;
  const side = flipped ? 'b' : 'w';
  V = null;
  T = { side, items: trainItems(side), k: 0, first: 0 };
  setPuzzle(0);
}
function setPuzzle(k) {
  Object.assign(T, { k, tries: 0, ok: false, busy: false, hint: false, shown: false, try: null, res: null, msg: '', done: false });
  renderCurrent();
}
async function trainMove(m) {
  const t = T, i = t.items[t.k], a = E[i - 1];
  if (!a || t.ok || t.busy) { boardKey = ''; renderBoard(); return; }
  t.tries++;
  t.try = { m, fen: m.after }; t.busy = true; t.res = null; t.msg = `Analizando ${fig(m.san)}…`;
  renderCurrent();
  let c;
  if (m.lan === a.best) c = { k: 'mejor' };
  else {
    try {
      await ensureEngine();
      const o = await evalPos(m.after, DEPTH_TIME[depth] || 2500, 'train');
      if (T !== t || t.items[t.k] !== i) return;
      c = classifyMove(a, o, { color: m.color, uci: m.lan, legal: 2 }, a.best);
    } catch (e) {
      t.busy = false; t.try = null; t.msg = 'No se pudo analizar la jugada.'; renderCurrent(); return;
    }
  }
  t.busy = false; t.res = c.k;
  if (c.k === 'mejor' || c.k === 'excelente') {
    t.ok = true;
    if (t.tries === 1 && !t.hint) t.first++;
    t.msg = `¡Bien! ${fig(m.san)} ${CLS[c.k].t}.`;
  } else {
    t.msg = c.k === 'buena' ? `${fig(m.san)} es buena, pero hay algo mejor. Intenta otra vez.` : `${fig(m.san)} ${CLS[c.k].t}. Intenta otra vez.`;
    setTimeout(() => { if (T === t && !t.ok && t.try?.m === m) { t.try = null; t.res = null; renderBoard(); } }, 1200);
  }
  renderCurrent();
}
function trainAction(act) {
  const t = T; if (!t) return;
  if (act === 'exit') { T = null; renderCurrent(); }
  else if (act === 'hint') { t.hint = true; renderCurrent(); }
  else if (act === 'show') { t.shown = true; t.ok = true; t.try = null; t.res = null; t.msg = ''; renderCurrent(); }
  else if (act === 'next') { if (t.k + 1 < t.items.length) setPuzzle(t.k + 1); else { t.done = true; renderCurrent(); } }
  else if (act === 'again') { t.first = 0; setPuzzle(0); }
}
function renderTrainCard() {
  const t = T, who = SIDE[t.side];
  const exit = '<button type="button" data-t="exit">Salir</button>';
  if (!t.items.length) {
    setCard(`<h2>Entrena tus errores</h2><p>No hay errores de ${who} para entrenar en esta partida${E.length < G.fens.length ? ' (el análisis aún no termina)' : ''}.</p><p class="muted">Gira el tablero para entrenar los del otro bando.</p>`, exit);
    return;
  }
  if (t.done) {
    setCard(`<h2>Entrenamiento terminado</h2><p>Resolviste <b>${t.first} de ${t.items.length}</b> a la primera, sin pista.</p>`,
      `<button type="button" class="go" data-t="again">Repetir</button>${exit}`);
    return;
  }
  const i = t.items[t.k], c = C[i], a = E[i - 1];
  let h = `<div class="vhead"><h2>Entrena tus errores</h2><span class="muted">${t.k + 1} de ${t.items.length} · juegan ${who}</span></div>` +
    `<p>En la partida se jugó <b>${esc(moveLabel(i))}</b> (${CLS[c.k].n.toLowerCase()}). Encuentra una jugada mejor.</p>`;
  if (t.msg) h += `<p class="tmsg">${t.res ? badge(t.res) + ' ' : ''}${esc(t.msg)}</p>`;
  if (t.hint && !t.ok) h += '<p class="muted">Pista: hay que mover la pieza marcada.</p>';
  if ((t.ok || t.shown) && a?.best) {
    h += `<p>La jugada del motor: <b>${esc(fig(sanOf(G.fens[i - 1], a.best)))}</b>.</p>`;
    const line = pvLine(G.fens[i - 1], a.pv);
    if (line) h += `<p class="pv">Continuación: ${esc(line)}</p>`;
  }
  const last = t.k + 1 >= t.items.length;
  setCard(h, (t.ok ? `<button type="button" class="go" data-t="next">${last ? 'Terminar' : 'Siguiente'}</button>` :
    '<button type="button" data-t="hint">Pista</button><button type="button" data-t="show">Ver solución</button>' +
    `<button type="button" data-t="next">${last ? 'Terminar' : 'Saltar'}</button>`) + exit);
}

/* ---------- Resumen de varias partidas ---------- */
let B = null, bgen = 0;
async function runBatch() {
  const list = found.slice(0, +$('bcount').value);
  const my = ++bgen;
  B = { games: [], total: list.length, done: false };
  $('pat').hidden = false;
  renderPatterns();
  $('pat').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  try { await ensureEngine(); }
  catch (e) { bmsg('No se pudo cargar el motor de análisis.', 0, true); return; }
  for (let gi = 0; gi < list.length; gi++) {
    const item = list[gi];
    let g;
    try { g = parse(item.pgn); } catch (e) { continue; }
    const Eb = [];
    for (let i = 0; i < g.fens.length; i++) {
      if (my !== bgen) return;
      await running;   // la partida abierta se analiza primero
      bmsg(`Analizando partida ${gi + 1} de ${list.length} (posición ${i + 1} de ${g.fens.length})…`, (gi + i / g.fens.length) / list.length);
      Eb[i] = await evalPos(g.fens[i], 500, 'batch', 11);
    }
    const { C: Cb } = review(g, Eb, g.bookN);
    B.games.push({ item, st: sideStats(g, Cb, item.as, g.clock), opening: g.opening, clock: !!g.clock });
    renderPatterns();
  }
  if (my === bgen) { B.done = true; renderPatterns(); }
}
function bmsg(t, frac, err) {
  $('bmsg').textContent = t;
  $('bprog').style.width = Math.round(frac * 100) + '%';
  $('bstatus').className = 'status' + (err ? ' err' : '');
}
const avg = xs => xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;
function renderPatterns() {
  const gs = B.games, n = gs.length;
  if (B.done) bmsg(`Listo: ${n} partidas analizadas (profundidad 11, más rápida que la revisión normal).`, 1);
  if (!n) { $('pbody').innerHTML = ''; $('ptitle').textContent = 'Tus patrones'; return; }
  const accAll = avg(gs.map(g => g.st.acc).filter(a => a != null));
  const sum = f => gs.reduce((s, g) => s + f(g.st), 0);
  const bad = sum(s => s.bad), grave = sum(s => s.grave), press = sum(s => s.pressureBad), fast = sum(s => s.fastBad);
  const ph = {};
  for (const k in PHASES) {
    const nn = sum(s => s.ph[k].n), ss = sum(s => s.ph[k].sum);
    ph[k] = { n: nn, acc: nn ? ss / nn : null, bad: sum(s => s.ph[k].bad) };
  }
  const ranked = Object.keys(PHASES).filter(k => ph[k].n >= 8).sort((a, b) => ph[a].acc - ph[b].acc);
  const weak = ranked.length > 1 ? ranked[0] : null;
  $('ptitle').textContent = weak ? `Tu fase más débil: ${{ apertura: 'la apertura', medio: 'el medio juego', final: 'el final' }[weak]}` : `Precisión media de ${accAll?.toFixed(1) ?? '–'}`;

  // Aperturas agrupadas por familia (lo que va antes de los dos puntos).
  const fam = new Map();
  for (const g of gs) {
    const name = (g.opening?.name || 'Sin identificar').split(':')[0];
    const f = fam.get(name) || { n: 0, w: 0, d: 0, l: 0, acc: [] };
    f.n++; f[g.item.res === 'win' ? 'w' : g.item.res === 'draw' ? 'd' : 'l']++;
    if (g.st.acc != null) f.acc.push(g.st.acc);
    fam.set(name, f);
  }
  const fams = [...fam.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 8);
  const weakOp = [...fam.entries()].filter(([, f]) => f.n >= 2 && f.acc.length).sort((a, b) => avg(a[1].acc) - avg(b[1].acc))[0];

  const notes = [];
  const IN = { apertura: 'la apertura', medio: 'el medio juego', final: 'el final' };
  if (weak) notes.push(`En ${IN[weak]} tu precisión es ${ph[weak].acc.toFixed(1)}, frente a ${ph[ranked.at(-1)].acc.toFixed(1)} en ${IN[ranked.at(-1)]}.`);
  if (bad && gs.some(g => g.clock)) notes.push(`${Math.round(press / bad * 100)} % de tus imprecisiones y errores fueron con poco tiempo en el reloj, y ${Math.round(fast / bad * 100)} % jugando en menos de 3 segundos.`);
  if (weakOp) notes.push(`La apertura donde peor juegas es ${weakOp[0]} (precisión ${avg(weakOp[1].acc).toFixed(1)} en ${weakOp[1].n} partidas).`);

  // Tendencia: de la más antigua a la más reciente.
  const chrono = [...gs].sort((a, b) => (a.item.date || 0) - (b.item.date || 0)).filter(g => g.st.acc != null);
  const W = 600, H = 120, lo = Math.max(0, Math.floor((Math.min(...chrono.map(g => g.st.acc), 100) - 5) / 10) * 10);
  const px = k => chrono.length > 1 ? 40 + k / (chrono.length - 1) * (W - 56) : W / 2, py = a => H - 12 - (a - lo) / (100 - lo) * (H - 24);
  const trend = chrono.length ? `<svg class="trend" viewBox="0 0 ${W} ${H}" role="img" aria-label="Precisión por partida, de la más antigua a la más reciente">` +
    `<line x1="34" x2="${W}" y1="${py(accAll).toFixed(1)}" y2="${py(accAll).toFixed(1)}" stroke="#8a7f74" stroke-dasharray="3 4"/>` +
    `<text x="6" y="${(py(100) + 4).toFixed(1)}" font-size="12" fill="#8a7f74">100</text><text x="6" y="${(py(lo) + 4).toFixed(1)}" font-size="12" fill="#8a7f74">${lo}</text>` +
    `<polyline fill="none" stroke="var(--acc)" stroke-width="2.5" points="${chrono.map((g, k) => `${px(k).toFixed(1)},${py(g.st.acc).toFixed(1)}`).join(' ')}"/>` +
    chrono.map((g, k) => `<circle cx="${px(k).toFixed(1)}" cy="${py(g.st.acc).toFixed(1)}" r="4.5" fill="${g.item.res === 'win' ? '#22a35a' : g.item.res === 'loss' ? '#dc3b34' : '#8a8f98'}"><title>vs ${esc(g.item.opp)}: ${g.st.acc.toFixed(1)}</title></circle>`).join('') + '</svg>' : '';

  const RESW = { win: 'Ganaste', loss: 'Perdiste', draw: 'Tablas' };
  $('pbody').innerHTML =
    `<div class="figs"><div><b>${accAll?.toFixed(1) ?? '–'}</b><span>precisión media</span></div>` +
    `<div><b>${(grave / n).toFixed(1)}</b><span>errores graves por partida</span></div>` +
    `<div><b>${(bad / n).toFixed(1)}</b><span>imprecisiones y errores por partida</span></div></div>` +
    (notes.length ? `<ul class="pnotes">${notes.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : '') +
    '<div class="pgrid"><div><h3>Precisión por fase</h3>' +
    Object.keys(PHASES).map(k => `<div class="prow"><span>${PHASES[k]}</span><span class="pbar"><i style="width:${(ph[k].acc ?? 0).toFixed(1)}%;background:${k === weak ? '#dc3b34' : 'var(--acc)'}"></i></span><b>${ph[k].acc != null ? ph[k].acc.toFixed(1) : '–'}</b><small>${(ph[k].bad / n).toFixed(1)} errores por partida</small></div>`).join('') +
    `</div><div><h3>Precisión partida a partida</h3>${trend}<p class="muted small">De la más antigua a la más reciente. Verde: ganaste; rojo: perdiste; gris: tablas.</p></div></div>` +
    '<div class="pgrid"><div><h3>Aperturas</h3><table class="stack"><thead><tr><th>Apertura</th><th class="n">Partidas</th><th class="n">G-T-P</th><th class="n">Precisión</th></tr></thead><tbody>' +
    fams.map(([name, f]) => `<tr><td>${esc(name)}</td><td class="n">${f.n}</td><td class="n">${f.w}-${f.d}-${f.l}</td><td class="n">${f.acc.length ? avg(f.acc).toFixed(1) : '–'}</td></tr>`).join('') +
    '</tbody></table></div><div><h3>Partidas</h3><div class="plist">' +
    gs.map((g, k) => `<button type="button" class="game" data-pg="${k}"><b>vs ${esc(g.item.opp)}</b><span><span class="res ${g.item.res}">${RESW[g.item.res]}</span> · precisión ${g.st.acc != null ? g.st.acc.toFixed(1) : '–'} · ${g.st.grave === 1 ? '1 error grave' : g.st.grave + ' errores graves'}</span></button>`).join('') +
    '</div></div></div>';
}

/* ---------- PGN anotado ---------- */
function annotated() {
  const h = G.headers;
  let out = Object.entries(h).filter(([k, v]) => v != null && v !== '').map(([k, v]) => `[${k} "${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`).join('\n');
  out += `${out ? '\n' : ''}[Annotator "Revisor de partidas · ${eng?.name || 'Stockfish'}, profundidad ${depth}"]\n\n`;
  let mt = '', needNum = true;
  G.plies.forEach((p, j) => {
    const i = j + 1, c = C[i];
    if (p.color === 'w') mt += `${p.n}. `; else if (needNum) mt += `${p.n}... `;
    mt += p.san;
    needNum = false;
    if (c && CLS[c.k].nag) {
      mt += ' ' + CLS[c.k].nag;
      const b = E[i - 1]?.best;
      if (b) { mt += ` {${CLS[c.k].n}. Mejor era ${sanOf(G.fens[i - 1], b)}.}`; needNum = true; }
    }
    mt += ' ';
  });
  return out + mt + (h.Result || '*') + '\n';
}
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; }
  catch (e) {
    const ta = document.createElement('textarea');
    ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (e2) {}
    ta.remove(); return ok;
  }
}

/* ---------- Importar partidas por usuario ---------- */
const SPEED = { ultraBullet: 'Ultrabala', bullet: 'Bala', blitz: 'Blitz', rapid: 'Rápida', classical: 'Clásica', daily: 'Diaria', correspondence: 'Diaria' };
const DRAWS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);
const RES = { win: 'Ganaste', loss: 'Perdiste', draw: 'Tablas' };
let found = [];

async function request(url, opts) {
  const r = await fetch(url, opts);
  if (r.status === 404) throw new Error('404');
  if (!r.ok) throw new Error('http ' + r.status);
  return r;
}
// chess.com guarda las partidas por mes: se leen los meses más recientes.
async function fromChessCom(user) {
  const u = user.toLowerCase();
  const { archives = [] } = await (await request(`https://api.chess.com/pub/player/${encodeURIComponent(u)}/games/archives`)).json();
  const out = [];
  for (const month of archives.slice(-3).reverse()) {
    const { games = [] } = await (await request(month)).json();
    for (const g of games.reverse()) {
      if (g.rules !== 'chess' || !g.pgn) continue;
      const white = g.white.username.toLowerCase() === u;
      const me = white ? g.white : g.black, opp = white ? g.black : g.white;
      out.push({
        pgn: g.pgn, as: white ? 'w' : 'b', opp: opp.username, oppElo: opp.rating,
        res: me.result === 'win' ? 'win' : DRAWS.has(me.result) ? 'draw' : 'loss',
        speed: SPEED[g.time_class] || g.time_class, date: (g.end_time || 0) * 1000
      });
    }
    if (out.length >= 30) break;
  }
  return out.slice(0, 30);
}
// lichess entrega las partidas como NDJSON: un objeto JSON por línea.
async function fromLichess(user) {
  const url = `https://lichess.org/api/games/user/${encodeURIComponent(user)}?max=30&pgnInJson=true&opening=true&clocks=true&evals=false`;
  const text = await (await request(url, { headers: { Accept: 'application/x-ndjson' } })).text();
  const u = user.toLowerCase();
  return text.split('\n').filter(Boolean).map(l => JSON.parse(l))
    .filter(g => g.variant === 'standard' && g.pgn && !['created', 'started', 'aborted', 'noStart'].includes(g.status))
    .map(g => {
      const white = (g.players.white.user?.name || '').toLowerCase() === u;
      const opp = white ? g.players.black : g.players.white;
      return {
        pgn: g.pgn, as: white ? 'w' : 'b',
        opp: opp.user?.name || (opp.aiLevel ? `Stockfish nivel ${opp.aiLevel}` : 'Anónimo'), oppElo: opp.rating,
        res: !g.winner ? 'draw' : (g.winner === 'white') === white ? 'win' : 'loss',
        speed: SPEED[g.speed] || g.speed, date: g.lastMoveAt || g.createdAt
      };
    });
}
function impMsg(t, err) {
  const el = $('impmsg');
  el.textContent = t; el.hidden = !t; el.className = 'impmsg' + (err ? ' err' : ' muted');
}
const fmtDate = ts => ts ? new Date(ts).toLocaleDateString('es-CL', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
function renderGames() {
  $('games').hidden = !found.length;
  $('batch').hidden = found.length < 2;
  $('games').innerHTML = found.map((g, i) => `<button type="button" class="game" data-g="${i}">` +
    `<b>vs ${esc(g.opp)}${g.oppElo ? ` (${esc(g.oppElo)})` : ''}</b>` +
    `<span><span class="res ${g.res}">${RES[g.res]}</span> · con ${g.as === 'w' ? 'blancas' : 'negras'} · ${esc(g.speed || '')} · ${esc(fmtDate(g.date))}</span></button>`).join('');
}
function openFound(g, btn) {
  document.querySelectorAll('.game.sel').forEach(x => x.classList.remove('sel'));
  btn?.classList.add('sel');
  $('pgn').value = g.pgn;
  flipped = g.as === 'b';   // tu color queda abajo
  if (load(g.pgn, false)) $('review').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
}

/* ---------- Eventos ---------- */
$('impForm').addEventListener('submit', async e => {
  e.preventDefault();
  const user = $('user').value.trim(), src = $('src').value;
  const site = src === 'lichess' ? 'lichess' : 'chess.com';
  if (!user) { impMsg('Escribe tu usuario.', true); $('user').focus(); return; }
  save('user', user); save('src', src);
  impMsg(`Buscando partidas en ${site}…`);
  $('find').disabled = true;
  try {
    found = src === 'lichess' ? await fromLichess(user) : await fromChessCom(user);
    renderGames();
    impMsg(found.length ? `${found.length === 1 ? '1 partida reciente' : found.length + ' partidas recientes'} de ${user}. Elige una para revisarla.` : `No encontré partidas recientes de ${user} en ${site}.`);
  } catch (err) {
    found = []; renderGames();
    impMsg(err.message === '404' ? `No existe el usuario ${user} en ${site}.` : `No pude conectar con ${site}. Revisa tu conexión o pega el PGN a mano.`, true);
  } finally {
    $('find').disabled = false;
  }
});
$('games').addEventListener('click', e => { const b = e.target.closest('.game'); if (b) openFound(found[+b.dataset.g], b); });
$('brun').addEventListener('click', runBatch);
$('pbody').addEventListener('click', e => { const b = e.target.closest('[data-pg]'); if (b && B) openFound(B.games[+b.dataset.pg].item); });

$('run').addEventListener('click', () => { load($('pgn').value, false); });
$('depth').addEventListener('change', e => { depth = +e.target.value; save('depth', depth); linesCache.clear(); if (G) analyze(); });
$('file').addEventListener('change', async e => {
  const f = e.target.files?.[0]; if (!f) return;
  $('pgn').value = await f.text(); e.target.value = '';
  load($('pgn').value, false);
});
addEventListener('dragover', e => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
addEventListener('drop', async e => {
  const f = e.dataTransfer?.files?.[0]; if (!f) return;
  e.preventDefault();
  $('pgn').value = await f.text();
  load($('pgn').value, false);
});

// Los botones y las flechas recorren la variante, los ejercicios o la partida, según el modo.
const step = d => T ? (T.items.length && !T.done && setPuzzle(Math.max(0, Math.min(T.items.length - 1, T.k + d)))) : V ? vgo(V.i + d) : go(cur + d);
const toStart = () => T ? (T.items.length && setPuzzle(0)) : V ? vgo(0) : go(0);
const toEnd = () => T ? (T.items.length && setPuzzle(T.items.length - 1)) : V ? vgo(V.fens.length - 1) : go(N());
$('first').addEventListener('click', toStart);
$('prev').addEventListener('click', () => step(-1));
$('next').addEventListener('click', () => step(1));
$('last').addEventListener('click', toEnd);
$('now').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.t) trainAction(b.dataset.t);
  else if (b.dataset.act === 'back') exitVariation();
  else if (b.dataset.act === 'undo') undoVar();
  else if (b.dataset.v) vgo(+b.dataset.v);
});
$('lines').addEventListener('click', e => {
  const b = e.target.closest('.line'); if (!b || !b.dataset.u) return;
  const fen = boardFen(), u = b.dataset.u;
  try { playMove(new Chess(fen).move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }), fen); } catch (err) {}
});
$('flip').addEventListener('click', () => {
  flipped = !flipped;
  if (!G) return;
  if (T) { startTraining(); return; }   // al girar se entrenan los errores del otro bando
  const sw = sideStats(G, C, 'w'), sb = sideStats(G, C, 'b');
  renderPlayers({ w: sw.acc, b: sb.acc }); renderBoard(); renderBar();
});
$('hint').addEventListener('change', () => { if (G) renderBoard(); });
$('reply').addEventListener('change', e => { save('reply', e.target.checked ? '1' : ''); if (V) evalVariation(); });
$('train').addEventListener('click', startTraining);
$('nextErr').addEventListener('click', () => {
  if (!G) return;
  const n = N();
  for (let s = 1; s <= n; s++) { const i = (cur + s - 1) % n + 1; if (C[i] && BAD.has(C[i].k)) { go(i); return; } }
  setMsg(E.length === G.fens.length ? 'No hay imprecisiones ni errores en esta partida.' : 'Aún no aparecen errores; el análisis sigue en curso.', E.length / G.fens.length);
});
$('moves').addEventListener('click', e => { const b = e.target.closest('.mv'); if (b) go(+b.dataset.i); });
const chartClick = (id, n) => $(id).addEventListener('click', e => {
  if (!G) return;
  const r = $(id).getBoundingClientRect();
  go(n(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))));
});
chartClick('chart', f => Math.round(f * N()));
chartClick('tchart', f => Math.min(N(), Math.floor(f * G.plies.length) + 1));
addEventListener('keydown', e => {
  if (view !== 'revisar') return;
  if (e.key === 'Escape' && (V || T) && !e.target.closest?.('textarea,input[type=text]')) { V = null; T = null; renderCurrent(); return; }
  if (!G || e.target.closest?.('textarea,input,select') || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key;
  if (k === 'ArrowLeft') step(-1);
  else if (k === 'ArrowRight') step(1);
  else if (k === 'Home') toStart();
  else if (k === 'End') toEnd();
  else if (k === 'f') $('flip').click();
  else return;
  e.preventDefault();
});
$('copy').addEventListener('click', async () => {
  if (!G) return;
  const ok = await copyText(annotated());
  $('copied').textContent = ok ? 'Copiado. Puedes pegarlo en lichess o chess.com.' : 'No se pudo copiar en este navegador.';
  setTimeout(() => { $('copied').textContent = ''; }, 4000);
});

/* ---------- Inicio ---------- */
// El libro de aperturas (dataset abierto de lichess) se carga aparte para no retrasar la página.
async function loadBook() {
  try {
    const j = await (await fetch(new URL('../lib/openings.json', import.meta.url))).json();
    const names = new Map(Object.entries(j.names)), all = new Set([...names.keys(), ...j.extra]);
    book = { names, has: e => all.has(e) };
    if (!G) return;
    G.bookN = bookDepth(G, book);
    G.opening = openingOf(G, book);
    if (E.length) { classifyAll(); for (let i = 1; i <= N(); i++) updateCell(i); }
    renderSummary(); renderCurrent();
  } catch (e) { /* sin libro solo no se marcan las jugadas de teoría */ }
}
/* ---------- Pestañas: Revisar partidas, Problemas y Aprender ---------- */
const VIEWS = ['revisar', 'problemas', 'aprender'];
let view = 'revisar', problemas = null, aprender = null;
// Desde una lección se puede saltar a Problemas con su tema.
function practice(theme) {
  save('pzTheme', theme);
  location.hash = '#problemas';
  problemas?.setTheme(theme);
}
const deps = { $, esc, save, read, judge: judgeMove, bestFor, practice };
function route() {
  const h = location.hash.slice(1);
  view = VIEWS.includes(h) ? h : 'revisar';
  for (const v of VIEWS) $('v-' + v).hidden = v !== view;
  document.querySelectorAll('.tabs a').forEach(a => a.hash === '#' + view ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  if (view === 'problemas' && !problemas) problemas = initProblemas(deps);
  if (view === 'aprender' && !aprender) aprender = initAprender(deps);
  if (view === 'revisar' && cg) { boardKey = shapeKey = ''; renderBoard(); cg.redrawAll(); }
}
addEventListener('hashchange', route);

function start() {
  const d = +read('depth');
  depth = DEPTH_TIME[d] ? d : 15; $('depth').value = String(depth);
  $('user').value = read('user') || '';
  $('src').value = read('src') === 'lichess' ? 'lichess' : 'chesscom';
  $('reply').checked = read('reply') === '1';
  cg = Chessground($('board'), {
    coordinates: true,
    animation: { enabled: true, duration: 180 },
    highlight: { lastMove: true, check: true },
    movable: { free: false, showDests: true, events: { after: (o, d) => onUserMove(o, d) } },
    draggable: { enabled: true, showGhost: true },
    premovable: { enabled: false },
    drawable: { enabled: false, visible: true }
  });
  const bro = new ResizeObserver(() => { if ($('board').clientWidth) cg.redrawAll(); }); bro.observe($('board'));
  const ro = new ResizeObserver(() => { drawChart(); drawTime(); }); ro.observe($('chart'));
  load(SAMPLE, true);
  loadBook();
  route();
}
start();
}
