/*
 * Revisor de partidas de ajedrez
 *
 * Flujo general:
 *   1. parse()      lee el PGN con chess.js y guarda cada posición (FEN) y cada jugada.
 *   2. analyze()    pide a Stockfish (en un Web Worker) la evaluación de cada posición.
 *   3. classifyAll() compara la evaluación antes y después de cada jugada y la clasifica.
 *   4. render*()    dibuja tablero, lista de jugadas, barra, gráfico y resumen.
 */
import { Chess } from '../lib/chess.js';
import { Chessground } from '../lib/chessground.min.js';
{
window.__rv = 1;
// Stockfish corre en un Web Worker para no congelar la página mientras piensa.
// Primero se intenta la versión WebAssembly (más rápida); si el navegador no la soporta, la versión asm.js.
const engineUrl = file => new URL('../lib/stockfish/' + file, import.meta.url);
const ENGINES = [
  { name: 'Stockfish 17', ok: () => typeof WebAssembly === 'object', make: () => new Worker(engineUrl('stockfish-17.1-lite-single-03e3232.js')) },
  { name: 'Stockfish 17', ok: () => true, make: () => new Worker(engineUrl('stockfish-17.1-asm-341ff22.js')) }
];
// Preferencias guardadas en este navegador (profundidad, usuario y sitio).
const save = (k, v) => { try { localStorage.setItem('revisor.' + k, v); } catch (e) {} };
const read = k => { try { return localStorage.getItem('revisor.' + k); } catch (e) { return null; } };
const $ = id => document.getElementById(id);

const SAMPLE = `[Event "Partida de la Ópera"]
[Site "París"]
[Date "1858.??.??"]
[White "Paul Morphy"]
[Black "Duque de Brunswick y conde Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7
8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7
14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;

const CLS = {
  mejor:       { n: 'Mejor',       s: '★',  c: '#22a35a', t: 'es la mejor jugada' },
  excelente:   { n: 'Excelente',   s: '!',  c: '#5fae45', t: 'es excelente' },
  buena:       { n: 'Buena',       s: '✓',  c: '#8c9a78', t: 'es una buena jugada' },
  imprecision: { n: 'Imprecisión', s: '?!', c: '#e0ac1c', t: 'es una imprecisión', nag: '$6' },
  error:       { n: 'Error',       s: '?',  c: '#ee7d22', t: 'es un error', nag: '$2' },
  grave:       { n: 'Error grave', s: '??', c: '#dc3b34', t: 'es un error grave', nag: '$4' },
  forzada:     { n: 'Forzada',     s: '□',  c: '#8a8f98', t: 'era la única jugada legal' }
};
const ORDER = ['mejor', 'excelente', 'buena', 'imprecision', 'error', 'grave', 'forzada'];
const BAD = new Set(['imprecision', 'error', 'grave']);
const DEPTH_TIME = { 12: 1000, 15: 2500, 18: 6000 };
const FIG = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘' };
const fig = san => san.replace(/[KQRBN]/g, m => FIG[m]);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let G = null;      // partida: { headers, plies, fens }
let E = [];        // evaluación de cada posición (perspectiva blancas)
let C = [];        // clasificación de cada jugada (índice 1..N)
let F = [];        // evaluación refinada: sigue la línea jugada mientras coincide con la del motor
let cur = 0, flipped = false, depth = 15, gen = 0, running = null, eng = null, cg = null;
const N = () => G ? G.fens.length - 1 : 0;

/* ---------- Lectura del PGN ---------- */
function castle(t) {
  return t.replace(/(^|[\s.])0-0-0(?=[+#\s!?]|$)/g, '$1O-O-O').replace(/(^|[\s.])0-0(?=[+#\s!?]|$)/g, '$1O-O');
}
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
  const fens = [hist[0].before, ...hist.map(m => m.after)];
  const plies = hist.map(m => ({
    san: m.san, uci: m.lan, from: m.from, to: m.to, color: m.color,
    n: +m.before.split(' ')[5], legal: new Chess(m.before).moves().length
  }));
  return { headers: c.getHeaders(), plies, fens };
}

/* ---------- Motor ---------- */
class Engine {
  constructor() { this.fns = new Set(); this.w = null; this.q = Promise.resolve(); this.tag = null; }
  init(make) {
    this.w = make();
    this.w.onmessage = e => { const l = typeof e.data === 'string' ? e.data : ''; for (const f of [...this.fns]) f(l); };
    const failed = new Promise((_, rej) => { this.w.onerror = () => rej(new Error('worker')); });
    const ok = (async () => {
      this.send('uci'); await this.wait(l => l === 'uciok', 90000);
      this.send('setoption name Hash value 32');
      this.send('isready'); await this.wait(l => l === 'readyok', 30000);
    })();
    return Promise.race([ok, failed]);
  }
  send(c) { this.w.postMessage(c); }
  wait(pred, ms) {
    return new Promise((res, rej) => {
      const f = l => { if (pred(l)) { this.fns.delete(f); clearTimeout(t); res(l); } };
      const t = setTimeout(() => { this.fns.delete(f); rej(new Error('timeout')); }, ms);
      this.fns.add(f);
    });
  }
  // Los análisis se ponen en fila: el de la partida y el de las variantes se turnan.
  go(fen, d, ms, tag) {
    const run = () => new Promise(res => {
      this.tag = tag;
      let last = null;
      const f = l => {
        if (l.startsWith('info ') && l.includes(' pv ') && !/bound/.test(l)) {
          const m = / score (cp|mate) (-?\d+)/.exec(l);
          if (m) last = { depth: +(/ depth (\d+)/.exec(l) || [0, 0])[1], type: m[1], v: +m[2], pv: l.split(' pv ')[1].trim().split(/\s+/) };
        } else if (l.startsWith('bestmove')) {
          this.fns.delete(f);
          this.tag = null;
          const bm = l.split(/\s+/)[1];
          res({ ...(last || {}), best: bm && bm !== '(none)' ? bm : null });
        }
      };
      this.fns.add(f);
      this.send('position fen ' + fen);
      this.send(`go depth ${d} movetime ${ms}`);
    });
    const job = this.q.then(run);
    this.q = job.catch(() => {});
    return job;
  }
  stop(tag) { if (this.w && this.tag === tag) this.send('stop'); }
  kill() { try { this.w?.terminate(); } catch (e) {} this.fns.clear(); }
}

async function startEngine() {
  let last;
  for (const src of ENGINES.filter(x => x.ok())) {
    const e = new Engine();
    try { await e.init(src.make); e.name = src.name; return e; }
    catch (err) { last = err; e.kill(); }
  }
  throw last || new Error('motor');
}
let engP = null;
function ensureEngine() {
  if (!engP) engP = startEngine().then(e => (eng = e), err => { engP = null; throw err; });
  return engP;
}

const winW = o => {
  if (o.mate != null) return o.mate > 0 ? 100 : o.mate < 0 ? 0 : 50;
  const cp = Math.max(-1000, Math.min(1000, o.cp || 0));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
};

async function evalPos(fen, ms, tag = 'game') {
  const ch = new Chess(fen);
  const stm = ch.turn();
  if (ch.isCheckmate()) return { over: 'mate', w: stm === 'w' ? 0 : 100, pv: [] };
  if (ch.isStalemate() || ch.isInsufficientMaterial()) return { over: 'tablas', cp: 0, w: 50, pv: [] };
  const r = await eng.go(fen, depth, ms, tag);
  const s = stm === 'w' ? 1 : -1;
  const o = { depth: r.depth || 0, best: r.best, pv: r.pv || [] };
  if (r.type === 'mate') o.mate = s * r.v; else o.cp = s * (r.v || 0);
  o.w = winW(o);
  return o;
}

// Si en la partida se jugó la jugada que el motor esperaba, la posición vale lo mismo que la siguiente,
// que se analizó una jugada más adelante. Así se corrigen combinaciones que el motor no veía completas.
function shiftBack(o, i) {
  const stm1 = G.fens[i + 1].split(' ')[1], stm0 = stm1 === 'w' ? 'b' : 'w';
  if (o.over === 'mate' || o.mate != null) {
    const winner = o.over === 'mate' ? stm0 : (o.mate > 0 ? 'w' : 'b');
    const plies = o.over === 'mate' ? 0 : (winner === stm1 ? 2 * Math.abs(o.mate) - 1 : 2 * Math.abs(o.mate));
    const n = Math.ceil((plies + 1) / 2);
    return { mate: winner === 'w' ? n : -n, w: winner === 'w' ? 100 : 0 };
  }
  return { cp: o.cp || 0, w: o.w };
}
function refine() {
  F = [];
  const n = E.length;
  for (let i = n - 1; i >= 0; i--) {
    const e = E[i];
    if (i < n - 1 && e.best && e.best === G.plies[i].uci) F[i] = { ...shiftBack(F[i + 1], i), via: F[i + 1].via ?? i + 1 };
    else F[i] = { ...e };
  }
}
// a y b: evaluación antes y después de la jugada p. best: la jugada que prefería el motor.
function classifyMove(a, b, p, best) {
  const gain = p.color === 'w' ? b.w - a.w : a.w - b.w;
  const loss = Math.max(0, -gain);
  let k;
  if (p.legal === 1) k = 'forzada';
  else if (best === p.uci || gain >= 0) k = 'mejor';
  else k = loss < 2 ? 'excelente' : loss < 5 ? 'buena' : loss < 10 ? 'imprecision' : loss < 20 ? 'error' : 'grave';
  const acc = Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
  return { k, loss, acc };
}
function classifyAll() {
  refine();
  C = [];
  for (let i = 1; i < F.length; i++) C[i] = classifyMove(F[i - 1], F[i], G.plies[i - 1], E[i - 1].best);
}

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
      if (my !== gen) return;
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
function openingName() {
  const h = G.headers;
  if (h.Opening) return h.Opening;
  if (h.ECOUrl) { const s = decodeURIComponent(h.ECOUrl.split('/').pop() || ''); return s.replace(/-/g, ' '); }
  return '';
}

/* ---------- Render ---------- */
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
  const cell = i => i ? `<button type="button" class="mv" id="m${i}" data-i="${i}">${esc(fig(G.plies[i - 1].san))}<em hidden></em></button>` : '<span></span>';
  $('moves').scrollTop = 0;
  $('moves').innerHTML = rows.map(r => `<div class="mrow"><span>${r.n}.</span>${cell(r.w)}${cell(r.b)}</div>`).join('');
}
function updateCell(i) {
  const el = $('m' + i), c = C[i];
  if (!el) return;
  const em = el.querySelector('em');
  if (c && BAD.has(c.k)) {
    em.hidden = false; em.textContent = CLS[c.k].s; em.style.background = CLS[c.k].c;
    el.style.color = CLS[c.k].c; el.title = CLS[c.k].n;
  } else { em.hidden = true; em.textContent = ''; el.style.color = ''; el.title = c ? CLS[c.k].n : ''; }
}

function renderPlayers(acc) {
  const h = G.headers;
  const card = col => {
    const nm = nameOf(col);
    const elo = col === 'w' ? h.WhiteElo : h.BlackElo;
    const a = acc?.[col];
    return `<span class="sw" style="background:${col === 'w' ? '#f4f1ec' : '#2a2622'}"></span><span>${esc(nm)}</span>` +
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
// Solo se reconfigura el tablero cuando cambia la posición, para no cortar una pieza que estés arrastrando.
let boardKey = '', shapeKey = '';
function renderBoard() {
  let fen, p, c, before, now;
  if (V) { fen = V.fens[V.i]; p = V.i ? V.moves[V.i - 1] : null; c = V.cls[V.i]; before = V.ev[V.i - 1]; now = V.ev[V.i]; }
  else { fen = G.fens[cur]; p = cur ? G.plies[cur - 1] : null; c = C[cur]; before = E[cur - 1]; now = E[cur]; }
  const ch = new Chess(fen), turn = ch.turn() === 'w' ? 'white' : 'black';
  const key = [fen, p?.uci, flipped].join('|');
  if (key !== boardKey) {
    boardKey = key;
    cg.set({
      fen, turnColor: turn, orientation: flipped ? 'black' : 'white',
      lastMove: p ? [p.from, p.to] : undefined, check: ch.inCheck() ? turn : false,
      movable: { color: turn, dests: ch.isGameOver() ? new Map() : destsOf(ch) }
    });
  }
  const shapes = [];
  if (p && c) {
    const b = before?.best;
    if (b && c.k !== 'mejor' && c.k !== 'forzada') shapes.push({ orig: b.slice(0, 2), dest: b.slice(2, 4), brush: 'green' });
    shapes.push({ orig: p.to, customSvg: { html: badgeSvg(c.k) } });
  }
  if ($('hint').checked && now?.best) shapes.push({ orig: now.best.slice(0, 2), dest: now.best.slice(2, 4), brush: 'blue' });
  const sk = JSON.stringify(shapes);
  if (sk !== shapeKey) { shapeKey = sk; cg.setAutoShapes(shapes); }
}

function renderBar() {
  const o = V ? V.ev[V.i] : F[cur], bar = $('ebar'), fill = bar.querySelector('i'), lab = bar.querySelector('b');
  bar.classList.toggle('flip', flipped);
  if (!o) { lab.textContent = ''; return; }
  fill.style.height = o.w.toFixed(1) + '%';
  const whiteSide = o.w >= 50;
  lab.textContent = evalStr(o).replace('+', '').replace('−M', 'M');
  lab.style.color = whiteSide ? '#2a2622' : '#f4f1ec';
  const atBottom = whiteSide !== flipped;
  lab.style.top = atBottom ? 'auto' : '0'; lab.style.bottom = atBottom ? '0' : 'auto';
}

function renderNow() {
  const box = $('now');
  if (cur === 0) {
    const op = openingName();
    box.innerHTML = `<h2>Posición inicial</h2>` +
      (op ? `<p>Apertura: <b>${esc(op)}</b></p>` : '') +
      (F[0] ? `<p>Evaluación: <b>${evalStr(F[0])}</b></p>` : '') +
      `<p class="muted">Avanza con ▶, con las flechas del teclado o haciendo clic en una jugada.</p>`;
    return;
  }
  const p = G.plies[cur - 1], c = C[cur], a = F[cur - 1], o = F[cur];
  if (!c) { box.innerHTML = `<h2>${esc(moveLabel(cur))}</h2><p class="muted">Analizando esta jugada…</p>`; return; }
  let h = `<h2>${badge(c.k)}<span>${esc(moveLabel(cur))}</span></h2><p><b>${esc(fig(p.san))}</b> ${CLS[c.k].t}.`;
  const best = E[cur - 1]?.best;
  if (c.k !== 'mejor' && c.k !== 'forzada' && best) h += ` Mejor era <b>${esc(fig(sanOf(G.fens[cur - 1], best)))}</b>.`;
  h += '</p>' + moveNotes(p, c, a, o);
  const via = o.via ?? cur;
  h += evalBlock(o, G.fens[cur], G.plies.slice(cur, via).map(q => q.uci).concat(E[via]?.pv || []),
    o.via ? 'siguiendo la línea de la partida' : 'profundidad ' + o.depth);
  box.innerHTML = h;
}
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

function markCurrent() {
  document.querySelectorAll('.mv.cur').forEach(b => b.classList.remove('cur'));
  const el = $('m' + cur);
  if (el) {
    el.classList.add('cur');
    const box = $('moves'), r = el.getBoundingClientRect(), br = box.getBoundingClientRect();
    if (r.top < br.top || r.bottom > br.bottom) box.scrollTop += r.top - br.top - box.clientHeight / 2 + r.height / 2;
  }
}

function drawChart() {
  const svg = $('chart'), W = svg.clientWidth || 600, H = 140;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  if (!G) { svg.innerHTML = ''; return; }
  const n = N(), x = i => n ? i / n * W : 0, y = w => H - w / 100 * H;
  const pts = [];
  for (let i = 0; i <= n && F[i]; i++) pts.push(`L${x(i).toFixed(1)} ${y(F[i].w).toFixed(1)}`);
  const area = pts.length ? `M0 ${H} ${pts.join(' ')} L${x(pts.length - 1).toFixed(1)} ${H} Z` : '';
  let dots = '';
  for (let i = 1; i <= n; i++) {
    const c = C[i];
    if (c && BAD.has(c.k)) dots += `<circle cx="${x(i).toFixed(1)}" cy="${y(F[i].w).toFixed(1)}" r="5" fill="${CLS[c.k].c}" stroke="#fff" stroke-width="1.5"><title>${esc(moveLabel(i))}: ${CLS[c.k].n}</title></circle>`;
  }
  svg.innerHTML = `<path d="${area}" fill="#efebe5"/>` +
    `<line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="#8a7f74" stroke-dasharray="3 4"/>` +
    `<line x1="${x(cur).toFixed(1)}" x2="${x(cur).toFixed(1)}" y1="0" y2="${H}" style="stroke:var(--acc)" stroke-width="2.5"/>` + dots;
}

function stats() {
  const side = col => {
    let n = 0, s = 0; const cnt = {};
    for (let i = 1; i < C.length; i++) {
      const c = C[i];
      if (!c || G.plies[i - 1].color !== col) continue;
      n++; s += c.acc; cnt[c.k] = (cnt[c.k] || 0) + 1;
    }
    return { acc: n ? s / n : null, cnt, n };
  };
  return { w: side('w'), b: side('b') };
}

function renderSummary() {
  const st = stats(), done = E.length === G.fens.length;
  renderPlayers({ w: st.w.acc, b: st.b.acc });
  const card = (col, nm) => {
    const a = st[col].acc;
    return `<div class="acard"><div class="nm">${esc(nm)}</div><div class="big">${a != null ? a.toFixed(1) : '–'}</div><small>precisión${done ? '' : ' (parcial)'}</small></div>`;
  };
  $('accs').innerHTML = card('w', nameOf('w')) + card('b', nameOf('b'));
  $('counts').innerHTML = `<thead><tr><th>Jugadas</th><th class="n">Blancas</th><th class="n">Negras</th></tr></thead><tbody>` +
    ORDER.map(k => `<tr><td>${badge(k)}${CLS[k].n}</td><td class="n">${st.w.cnt[k] || 0}</td><td class="n">${st.b.cnt[k] || 0}</td></tr>`).join('') + '</tbody>';
  let worst = 0;
  for (let i = 1; i < C.length; i++) if (C[i] && BAD.has(C[i].k) && (!worst || C[i].loss > C[worst].loss)) worst = i;
  $('gtitle').textContent = worst ? `Momento clave: ${moveLabel(worst)} (${CLS[C[worst].k].n.toLowerCase()})`
    : done ? 'Partida sin imprecisiones ni errores' : 'Evolución de la partida';
}

function renderCurrent() { renderBoard(); renderBar(); if (V) renderVarNow(); else renderNow(); markCurrent(); drawChart(); }
function renderAll() { renderPlayers(); renderSummary(); renderCurrent(); }

function afterEval() {
  classifyAll();
  for (let i = 1; i <= N(); i++) updateCell(i);
  renderSummary();
  renderBoard(); renderBar(); if (!V) renderNow(); drawChart();
}

function go(i) { if (!G) return; V = null; cur = Math.max(0, Math.min(N(), i)); renderCurrent(); }

function load(text, isSample, ply) {
  let g;
  try { g = parse(text); }
  catch (e) { $('perr').textContent = e.message; $('perr').hidden = false; return false; }
  $('perr').hidden = true;
  G = g; E = []; C = []; F = []; V = null;
  cur = ply != null ? Math.min(ply, N()) : isSample ? Math.min(19, N()) : 0;
  $('sample').hidden = !isSample;
  renderMoves(); renderAll();
  analyze();
  return true;
}

/* ---------- Variantes: probar jugadas en el tablero ---------- */
// V guarda la variante en curso: desde qué jugada de la partida sale (base), sus posiciones,
// jugadas, evaluaciones y clasificaciones, y en qué jugada de la variante estás (i).
let V = null;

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

async function onUserMove(orig, dest) {
  const fen = V ? V.fens[V.i] : G.fens[cur];
  const ch = new Chess(fen), pc = ch.get(orig);
  let promotion;
  if (pc?.type === 'p' && (dest[1] === '8' || dest[1] === '1')) {
    promotion = await askPromotion(pc.color);
    if (!promotion) { boardKey = ''; renderBoard(); return; }
  }
  let m;
  try { m = ch.move({ from: orig, to: dest, promotion }); }
  catch (e) { boardKey = ''; renderBoard(); return; }
  // Si jugaste lo mismo que en la partida, solo se avanza.
  if (!V && cur < N() && G.plies[cur].uci === m.lan) { go(cur + 1); return; }
  if (!V) V = { base: cur, fens: [fen], moves: [], ev: [], cls: [], i: 0 };
  addVarMove(m);
  evalVariation();
}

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
      renderBoard(); renderBar(); renderVarNow();
    }
  } catch (e) {
    if (V === v) { v.err = true; renderVarNow(); }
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

function renderVarNow() {
  const v = V, box = $('now');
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
    else {
      h += `<p>${badge(c.k)} <b>${esc(fig(p.san))}</b> ${CLS[c.k].t}.`;
      if (c.k !== 'mejor' && c.k !== 'forzada' && a.best) h += ` Mejor era <b>${esc(fig(sanOf(v.fens[v.i - 1], a.best)))}</b>.`;
      h += (p.auto ? ' <span class="muted">(respuesta del motor)</span>' : '') + '</p>';
      h += moveNotes(p, c, a, o) + evalBlock(o, v.fens[v.i], o.pv || [], 'profundidad ' + o.depth);
    }
  }
  h += '<div class="vbtn"><button type="button" class="go" data-act="back">Volver a la partida</button><button type="button" data-act="undo">Deshacer</button></div>';
  box.innerHTML = h;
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

/* ---------- Eventos ---------- */
$('run').addEventListener('click', () => { load($('pgn').value, false); });
$('depth').addEventListener('change', e => { depth = +e.target.value; save('depth', depth); if (G) analyze(); });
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
// Los botones y flechas recorren la variante si estás en una, o la partida si no.
const step = d => V ? vgo(V.i + d) : go(cur + d);
const toStart = () => V ? vgo(0) : go(0);
const toEnd = () => V ? vgo(V.fens.length - 1) : go(N());
$('first').addEventListener('click', toStart);
$('prev').addEventListener('click', () => step(-1));
$('next').addEventListener('click', () => step(1));
$('last').addEventListener('click', toEnd);
$('now').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || !V) return;
  if (b.dataset.act === 'back') { exitVariation(); $('board').focus?.(); }
  else if (b.dataset.act === 'undo') undoVar();
  else if (b.dataset.v) vgo(+b.dataset.v);
});
$('reply').addEventListener('change', e => { save('reply', e.target.checked ? '1' : ''); if (V) evalVariation(); });
$('flip').addEventListener('click', () => {
  flipped = !flipped;
  if (!G) return;
  const st = stats();
  renderPlayers({ w: st.w.acc, b: st.b.acc }); renderBoard(); renderBar();
});
$('hint').addEventListener('change', () => { if (G) renderBoard(); });
$('nextErr').addEventListener('click', () => {
  if (!G) return;
  const n = N();
  for (let s = 1; s <= n; s++) { const i = (cur + s - 1) % n + 1; if (C[i] && BAD.has(C[i].k)) { go(i); return; } }
  setMsg(E.length === G.fens.length ? 'No hay imprecisiones ni errores en esta partida.' : 'Aún no aparecen errores; el análisis sigue en curso.', E.length / G.fens.length);
});
$('moves').addEventListener('click', e => { const b = e.target.closest('.mv'); if (b) go(+b.dataset.i); });
$('chart').addEventListener('click', e => {
  if (!G) return;
  const r = $('chart').getBoundingClientRect();
  go(Math.round((e.clientX - r.left) / r.width * N()));
});
addEventListener('keydown', e => {
  if (e.key === 'Escape' && V && !e.target.closest?.('textarea,input[type=text]')) { exitVariation(); return; }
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

// chess.com guarda las partidas por mes: se leen los dos últimos meses.
async function fromChessCom(user) {
  const u = user.toLowerCase();
  const { archives = [] } = await (await request(`https://api.chess.com/pub/player/${encodeURIComponent(u)}/games/archives`)).json();
  const out = [];
  for (const month of archives.slice(-2).reverse()) {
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
  const url = `https://lichess.org/api/games/user/${encodeURIComponent(user)}?max=30&pgnInJson=true&opening=true&clocks=false&evals=false`;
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
  const box = $('games');
  box.hidden = !found.length;
  box.innerHTML = found.map((g, i) => `<button type="button" class="game" data-g="${i}">` +
    `<b>vs ${esc(g.opp)}${g.oppElo ? ` (${esc(g.oppElo)})` : ''}</b>` +
    `<span><span class="res ${g.res}">${RES[g.res]}</span> · con ${g.as === 'w' ? 'blancas' : 'negras'} · ${esc(g.speed || '')} · ${esc(fmtDate(g.date))}</span></button>`).join('');
}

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
$('games').addEventListener('click', e => {
  const b = e.target.closest('.game'); if (!b) return;
  const g = found[+b.dataset.g];
  document.querySelectorAll('.game.sel').forEach(x => x.classList.remove('sel'));
  b.classList.add('sel');
  $('pgn').value = g.pgn;
  flipped = g.as === 'b';   // tu color queda abajo
  if (load(g.pgn, false)) {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    $('review').scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
  }
});

/* ---------- Inicio ---------- */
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
  const bro = new ResizeObserver(() => cg.redrawAll()); bro.observe($('board'));
  const ro = new ResizeObserver(drawChart); ro.observe($('chart'));
  load(SAMPLE, true);
}
start();
}
